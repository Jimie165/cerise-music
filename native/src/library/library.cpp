#include "library/library.hpp"
#include "platform/text.hpp"
#include <algorithm>
#include <array>
#include <chrono>
#include <format>
#include <fstream>
#include <map>
#include <print>
#include <ranges>
#include <set>

namespace cerise {
namespace {
std::string now() {
    return std::format("{:%FT%TZ}",
                       std::chrono::floor<std::chrono::seconds>(std::chrono::system_clock::now()));
}
struct StatementCloser {
    void operator()(sqlite3_stmt* statement) const noexcept { sqlite3_finalize(statement); }
};
std::int64_t nowMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::system_clock::now().time_since_epoch())
        .count();
}
std::int64_t tzOffsetMinutes() {
    const auto info = std::chrono::current_zone()->get_info(std::chrono::system_clock::now());
    return std::chrono::duration_cast<std::chrono::minutes>(info.offset).count();
}
// Playback session IDs restart with each core process; the run ID keeps them distinct on disk.
const std::int64_t coreRun = nowMs();
template <std::size_t N>
std::string oneOf(const Json& value, const std::array<std::string_view, N>& allowed,
                  std::string_view name) {
    const auto text = value.get<std::string>();
    if (!std::ranges::contains(allowed, text))
        throw Error("INVALID_INPUT", std::format("Invalid {}: {}", name, text));
    return text;
}
Json boundedText(const Json& value, std::size_t limit) {
    if (value.is_null())
        return value;
    if (!value.is_string() || value.get<std::string>().size() > limit)
        throw Error("INVALID_INPUT", "History text is too long");
    return value;
}
Json recommendationMetadata(const Json& item) {
    auto result = Json::object();
    for (const auto* key :
         {"path", "title", "artist", "album", "album_artist", "genre", "year", "release_date",
          "language", "duration", "isrc", "recording_id", "track_number", "disc_number"})
        if (item.contains(key) && !item.at(key).is_null() && item.at(key) != "" &&
            item.at(key) != 0)
            result[key] = item.at(key);
    if (item.contains("online")) {
        auto online = Json::object();
        for (const auto* key : {"provider", "id", "album_id", "artists"})
            if (item.at("online").contains(key))
                online[key] = item.at("online").at(key);
        result["online"] = online;
    }
    return result;
}
constexpr std::array<std::string_view, 7> triggers{"select", "auto",    "next",  "previous",
                                                   "repeat", "restore", "reload"};
constexpr std::array<std::string_view, 6> contexts{"library",  "album",  "artist",
                                                   "playlist", "search", "recent"};
constexpr std::array<std::string_view, 3> repeatModes{"off", "all", "one"};
constexpr std::array<std::string_view, 12> endReasons{
    "completed", "skip_next",   "skip_previous", "switch",      "reload",   "replay",
    "stop",      "interrupted", "error",         "history_off", "app_exit", "unknown"};
// Bumped whenever recording is switched or cleared; shared by every Library in the process.
std::atomic<std::uint64_t>& historyRevisionCounter() {
    static std::atomic<std::uint64_t> revision{0};
    return revision;
}
std::string normal(const fs::path& value) {
    auto result = utf8(fs::weakly_canonical(value));
    std::ranges::transform(result, result.begin(),
                           [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return result;
}
// Tells artists apart as the interface does (artistNameKey): SQLite only folds ASCII letters.
std::u16string artistKey(const std::string& name) {
    auto key = toUtf16(name);
    // The whitespace that JavaScript trims.
    constexpr std::u16string_view blank = u"\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004"
                                          u"\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029"
                                          u"\u202f\u205f\u3000\ufeff";
    key.erase(key.find_last_not_of(blank) + 1);
    key.erase(0, key.find_first_not_of(blank));
    auto lower = lowercase(key);
    // Lowercasing a capital sigma gives either form of the letter, so both count as one.
    std::ranges::replace(lower, u'\u03c2', u'\u03c3');
    return lower;
}
// A local file's loudness is valid only for the content it was measured from.
// An online loudness key ends with its encoded resource version after the last '@'; the part
// up to and including it names the source, shared by all its versions. Empty for local keys.
std::string loudnessSource(const std::string& key) {
    const auto version = key.rfind('@');
    return key.starts_with("online://") && version != std::string::npos ? key.substr(0, version + 1)
                                                                        : std::string{};
}
// Online keys carry their version instead and have no stamp. A local file that cannot be read
// gets a stamp of its own, so a failure recorded meanwhile goes once the file is back.
std::string loudnessStamp(const std::string& key) {
    if (key.starts_with("online://"))
        return {};
    std::error_code error;
    const auto file = path(key);
    const auto size = fs::file_size(file, error);
    if (error)
        return "unavailable";
    const auto written = fs::last_write_time(file, error);
    return error ? "unavailable" : std::format("{}:{}", size, written.time_since_epoch().count());
}
} // namespace
Library::Library(const fs::path& data, Emit emit) : media_(data), emit_(std::move(emit)) {
    fs::create_directories(data);
    const auto code = sqlite3_open_v2(utf8(data / "library.sqlite3").c_str(), std::out_ptr(db_),
                                      SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nullptr);
    if (code != SQLITE_OK)
        throw Error("DATABASE", db_ ? sqlite3_errmsg(db_.get()) : "Cannot open library");
    sqlite3_busy_timeout(db_.get(), 5000);
    query("PRAGMA foreign_keys=ON");
    query("PRAGMA journal_mode=WAL");
    query("BEGIN IMMEDIATE");
    query("CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL)");
    const auto version = query("SELECT version FROM schema_version");
    const auto current = version.empty() ? 0 : version[0]["version"].get<int>();
    if (current < 0 || current > 5)
        throw Error("DATABASE", "Unsupported Cerise library version");
    if (version.empty())
        query("INSERT INTO schema_version VALUES(5)");
    query("CREATE TABLE IF NOT EXISTS songs(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT NOT "
          "NULL COLLATE "
          "NOCASE UNIQUE,data TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active')");
    query("CREATE TABLE IF NOT EXISTS online_library(song_id INTEGER PRIMARY KEY "
          "REFERENCES songs(id) ON DELETE CASCADE)");
    query("CREATE TEMP VIEW library_songs AS SELECT id,path,data,status FROM songs "
          "WHERE status='active' AND (path NOT LIKE 'online://%' OR id IN (SELECT song_id FROM "
          "online_library))");
    query("CREATE TABLE IF NOT EXISTS folders(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT NOT "
          "NULL COLLATE "
          "NOCASE UNIQUE,created_at TEXT NOT NULL)");
    query("CREATE TABLE IF NOT EXISTS song_folders(song_id INTEGER NOT NULL REFERENCES songs(id) "
          "ON DELETE CASCADE,folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE "
          "CASCADE,PRIMARY KEY(song_id,folder_id))");
    query("CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT "
          "NULL,description TEXT,cover_path TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT "
          "NULL,last_played_at TEXT)");
    query("CREATE TABLE IF NOT EXISTS playlist_sources(playlist_id INTEGER PRIMARY KEY REFERENCES "
          "playlists(id) ON DELETE CASCADE,source TEXT NOT NULL UNIQUE)");
    query("CREATE TABLE IF NOT EXISTS playlist_items(id INTEGER PRIMARY KEY "
          "AUTOINCREMENT,playlist_id INTEGER "
          "NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,song_id INTEGER NOT NULL REFERENCES "
          "songs(id) ON DELETE CASCADE,position INTEGER NOT NULL,added_at INTEGER)");
    query("CREATE INDEX IF NOT EXISTS playlist_order ON playlist_items(playlist_id,position)");
    query("CREATE INDEX IF NOT EXISTS playlist_song ON playlist_items(song_id)");
    // Loved artists by name, with the online page they were loved on, if any.
    query("CREATE TABLE IF NOT EXISTS favorite_artists(name TEXT PRIMARY KEY,provider TEXT,"
          "artist_id TEXT,cover TEXT)");
    query("CREATE TABLE IF NOT EXISTS queue(id INTEGER PRIMARY KEY AUTOINCREMENT,song_id INTEGER "
          "NOT NULL "
          "REFERENCES songs(id) ON DELETE CASCADE,position INTEGER NOT NULL)");
    query("CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)");
    query("CREATE TABLE IF NOT EXISTS online_lyrics(path TEXT PRIMARY KEY,lyrics_text "
          "TEXT,offset_ms INTEGER NOT NULL)");
    // Measured track loudness by playback key. A null level marks a file that cannot be measured.
    query("CREATE TABLE IF NOT EXISTS loudness(key TEXT PRIMARY KEY COLLATE NOCASE,lufs REAL,"
          "peak REAL,stamp TEXT NOT NULL)");
    // v2: listening history. Behaviour tables keep media_path so rows outlive removed songs.
    if (current == 1) {
        query("ALTER TABLE playlist_items ADD COLUMN added_at INTEGER");
        query("UPDATE schema_version SET version=2");
    }
    query("CREATE TABLE IF NOT EXISTS play_events(id INTEGER PRIMARY KEY AUTOINCREMENT,"
          "run_id INTEGER NOT NULL,session_id INTEGER NOT NULL,song_id INTEGER REFERENCES "
          "songs(id) ON DELETE SET NULL,media_path TEXT NOT NULL,started_at INTEGER NOT NULL,"
          "ended_at INTEGER NOT NULL,tz_offset_min INTEGER NOT NULL,start_position_ms INTEGER NOT "
          "NULL,max_position_ms INTEGER NOT NULL,listened_ms INTEGER NOT NULL,duration_ms "
          "INTEGER,seek_count INTEGER NOT NULL,pause_count INTEGER NOT NULL,end_reason TEXT,"
          "trigger TEXT NOT NULL,context_type TEXT,context_ref TEXT,user_queued INTEGER NOT NULL,"
          "shuffle INTEGER NOT NULL,repeat_mode TEXT NOT NULL)");
    query("CREATE INDEX IF NOT EXISTS play_events_song ON play_events(song_id)");
    query("CREATE INDEX IF NOT EXISTS play_events_time ON play_events(started_at)");
    query("CREATE TABLE IF NOT EXISTS playback_errors(id INTEGER PRIMARY KEY AUTOINCREMENT,"
          "run_id INTEGER NOT NULL,session_id INTEGER NOT NULL,song_id INTEGER REFERENCES "
          "songs(id) ON DELETE SET NULL,media_path TEXT NOT NULL,occurred_at INTEGER NOT NULL,"
          "error_code TEXT NOT NULL,message TEXT NOT NULL,trigger TEXT NOT NULL,context_type "
          "TEXT,context_ref TEXT,UNIQUE(run_id,session_id))");
    query("CREATE TABLE IF NOT EXISTS feedback_events(id INTEGER PRIMARY KEY AUTOINCREMENT,"
          "song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL,media_path TEXT NOT NULL,"
          "type TEXT NOT NULL,context_ref TEXT,created_at INTEGER NOT NULL)");
    query("CREATE INDEX IF NOT EXISTS feedback_events_song ON feedback_events(song_id)");
    query("CREATE TABLE IF NOT EXISTS song_preferences(song_id INTEGER PRIMARY KEY REFERENCES "
          "songs(id) ON DELETE CASCADE,disliked INTEGER NOT NULL,disliked_at INTEGER,updated_at "
          "INTEGER NOT NULL)");
    query("CREATE TABLE IF NOT EXISTS search_interactions(id INTEGER PRIMARY KEY AUTOINCREMENT,"
          "query TEXT NOT NULL,scope TEXT NOT NULL,action TEXT NOT NULL,target_ref TEXT,position "
          "INTEGER,result_count INTEGER,created_at INTEGER NOT NULL)");
    if (current < 3) {
        query("ALTER TABLE play_events ADD COLUMN details TEXT NOT NULL DEFAULT '{}'");
        query("ALTER TABLE feedback_events ADD COLUMN context TEXT NOT NULL DEFAULT '{}'");
        query("UPDATE schema_version SET version=3");
    }
    query("CREATE TABLE IF NOT EXISTS activity_events(event_id TEXT PRIMARY KEY,run_id INTEGER NOT "
          "NULL,"
          "created_at INTEGER NOT NULL,type TEXT NOT NULL,data TEXT NOT NULL)");
    query("CREATE INDEX IF NOT EXISTS activity_events_time ON activity_events(created_at)");
    query("CREATE TABLE IF NOT EXISTS home_activity(target TEXT,local_day TEXT,engaged INTEGER,"
          "last_at INTEGER,PRIMARY KEY(target,local_day,engaged)) WITHOUT ROWID");
    query("CREATE INDEX IF NOT EXISTS songs_file_identity ON "
          "songs(json_extract(data,'$.file_identity'))");
    query("CREATE TABLE IF NOT EXISTS song_snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT,song_id "
          "INTEGER NOT NULL,media_path TEXT NOT NULL,data TEXT NOT NULL,recorded_at INTEGER NOT "
          "NULL)");
    query("CREATE TABLE IF NOT EXISTS play_observations(play_event_id INTEGER NOT NULL REFERENCES "
          "play_events(id) ON DELETE CASCADE,kind TEXT NOT NULL,sequence INTEGER NOT NULL,data "
          "TEXT NOT NULL,PRIMARY KEY(play_event_id,kind,sequence))");
    if (current < 4) {
        for (const auto& row : query("SELECT id,data FROM song_snapshots"))
            query("UPDATE song_snapshots SET data=? WHERE id=?",
                  {recommendationMetadata(Json::parse(row.at("data").get<std::string>())).dump(),
                   row.at("id")});
        for (const auto& row : query("SELECT id,details FROM play_events")) {
            auto details = Json::parse(row.at("details").get<std::string>());
            if (details.contains("song_snapshot") && details.at("song_snapshot").is_object())
                details["song_snapshot"] = recommendationMetadata(details.at("song_snapshot"));
            for (const auto* key : {"controls", "segments"}) {
                if (details.contains(key)) {
                    int sequence = 0;
                    for (const auto& observation : details.at(key))
                        query("INSERT OR IGNORE INTO play_observations VALUES(?,?,?,?)",
                              {row.at("id"), key, sequence++, observation.dump()});
                    details.erase(key);
                }
            }
            query("UPDATE play_events SET details=? WHERE id=?", {details.dump(), row.at("id")});
        }
        query("UPDATE schema_version SET version=4");
    }
    if (current < 5) {
        query("CREATE TABLE IF NOT EXISTS local_lyrics(song_id INTEGER PRIMARY KEY REFERENCES "
              "songs(id) ON DELETE CASCADE,lyrics_text TEXT NOT NULL)");
        query("INSERT INTO local_lyrics SELECT id,json_extract(data,'$.lyrics_text') FROM songs "
              "WHERE path NOT LIKE 'online://%' AND json_type(data,'$.lyrics_text')='text'");
        query("UPDATE songs SET data=json_remove(data,'$.lyrics_text','$.embedded_lyrics') "
              "WHERE path NOT LIKE 'online://%' AND (json_type(data,'$.lyrics_text') IS NOT NULL "
              "OR json_type(data,'$.embedded_lyrics') IS NOT NULL)");
        query("UPDATE schema_version SET version=5");
    }
    // The single definition of what a listen means, over the raw facts. Views are rebuilt on
    // every start so a changed rule applies to all history without a migration.
    // - counted: 30 s heard, or half of a shorter song.
    // - skipped: left by the user (next or another song) before counting and before the last
    //   10% of the song. Going back, replaying the same song, and leaving a song that repeat-one
    //   is looping after it already played through are navigation, not rejection.
    query("DROP VIEW IF EXISTS song_play_stats");
    query("DROP VIEW IF EXISTS play_event_outcomes");
    query("CREATE VIEW play_event_outcomes AS SELECT id,song_id,started_at,counted,NOT counted "
          "AND end_reason IN ('skip_next','switch') AND trigger<>'repeat' AND (coalesce("
          "duration_ms,0)<=0 OR max_position_ms<duration_ms*0.9) AS skipped FROM (SELECT *,"
          "listened_ms>=CASE WHEN duration_ms>0 THEN min(30000,duration_ms/2) ELSE 30000 END AS "
          "counted FROM play_events)");
    query("CREATE VIEW song_play_stats AS SELECT song_id,count(*) AS play_count,max(started_at) "
          "AS last_played_at FROM play_event_outcomes WHERE counted AND song_id IS NOT NULL GROUP "
          "BY song_id");
    query("COMMIT");
}
Json Library::query(std::string_view sql, std::initializer_list<Json> bindings) {
    auto* connection = db_.get();
    std::unique_ptr<sqlite3_stmt, StatementCloser> statement;
    if (sqlite3_prepare_v2(connection, sql.data(), static_cast<int>(sql.size()),
                           std::out_ptr(statement), nullptr) != SQLITE_OK)
        throw Error("DATABASE", sqlite3_errmsg(connection));
    auto* raw = statement.get();
    int index = 0;
    for (const auto& value : bindings) {
        ++index;
        int result = SQLITE_OK;
        if (value.is_null())
            result = sqlite3_bind_null(raw, index);
        else if (value.is_boolean())
            result = sqlite3_bind_int(raw, index, value.get<bool>() ? 1 : 0);
        else if (value.is_number_integer())
            result = sqlite3_bind_int64(raw, index, value.get<std::int64_t>());
        else if (value.is_number())
            result = sqlite3_bind_double(raw, index, value.get<double>());
        else if (value.is_string()) {
            const auto text = value.get<std::string>();
            result = sqlite3_bind_text(raw, index, text.data(), static_cast<int>(text.size()),
                                       SQLITE_TRANSIENT);
        } else
            throw Error("INVALID_INPUT", "Invalid database parameter");
        if (result != SQLITE_OK)
            throw Error("DATABASE", sqlite3_errmsg(connection));
    }
    Json rows = Json::array();
    int result = SQLITE_OK;
    while ((result = sqlite3_step(raw)) == SQLITE_ROW) {
        Json row = Json::object();
        for (int i = 0; i < sqlite3_column_count(raw); ++i) {
            const std::string name = sqlite3_column_name(raw, i);
            switch (sqlite3_column_type(raw, i)) {
            case SQLITE_INTEGER:
                row[name] = sqlite3_column_int64(raw, i);
                break;
            case SQLITE_FLOAT:
                row[name] = sqlite3_column_double(raw, i);
                break;
            case SQLITE_NULL:
                row[name] = nullptr;
                break;
            default:
                // SQLite returns UTF-8 bytes through its unsigned-char C ABI.
                row[name] = std::string(
                    static_cast<const char*>(static_cast<const void*>(sqlite3_column_text(raw, i))),
                    static_cast<std::size_t>(sqlite3_column_bytes(raw, i)));
                break;
            }
        }
        rows.push_back(std::move(row));
    }
    if (result != SQLITE_DONE)
        throw Error("DATABASE", sqlite3_errmsg(connection));
    return rows;
}
Json Library::transaction(const std::function<Json()>& operation) {
    query("BEGIN IMMEDIATE");
    try {
        auto result = operation();
        query("COMMIT");
        return result;
    } catch (...) {
        query("ROLLBACK");
        throw;
    }
}
Json Library::songs(std::string_view sql, std::initializer_list<Json> bindings) {
    auto result = Json::array();
    for (const auto& row : query(sql, bindings)) {
        auto value = Json::parse(row.at("data").get<std::string>());
        // Queue flags belong to a playback instance, including for previously stored online songs.
        value.erase("is_queue_item");
        value.erase("queue_context");
        value["id"] = row.at("id");
        value["path"] = row.at("path");
        value["status"] = row.at("status");
        if (row.contains("unique_id"))
            value["unique_id"] = row["unique_id"];
        result.push_back(std::move(value));
    }
    return result;
}
Json Library::song(std::int64_t id) {
    auto result = songs("SELECT id,path,data,status FROM songs WHERE id=?", {id});
    if (result.empty())
        throw Error("NOT_FOUND", "Song is not in the library");
    return result[0];
}
void Library::save(const Json& item) {
    if (historyEnabled()) {
        const auto previous = query("SELECT path,data FROM songs WHERE id=?", {item.at("id")});
        if (!previous.empty()) {
            const auto old =
                recommendationMetadata(Json::parse(previous[0].at("data").get<std::string>()));
            const auto next = recommendationMetadata(item);
            bool changed = false;
            for (const auto& [key, value] : old.items())
                if (!next.contains(key) || next.at(key) != value)
                    changed = true;
            if (changed)
                query("INSERT INTO song_snapshots(song_id,media_path,data,recorded_at) "
                      "VALUES(?,?,?,?)",
                      {item.at("id"), previous[0].at("path"), old.dump(), nowMs()});
        }
    }
    query("UPDATE songs SET data=? WHERE id=?", {item.dump(), item.at("id")});
}
Json Library::settings(std::string_view key, const Json& fallback) {
    auto values = query("SELECT value FROM settings WHERE key=?", {key});
    return values.empty() ? fallback : Json::parse(values[0]["value"].get<std::string>());
}
void Library::setting(std::string_view key, const Json& value) {
    query("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          {key, value.dump()});
}
Json Library::upsert(Json item, std::optional<std::int64_t> folder) {
    auto rows = songs("SELECT id,path,data,status FROM songs WHERE path=?", {item.at("path")});
    if (rows.empty() && item.contains("file_identity")) {
        auto previous = songs("SELECT id,path,data,status FROM songs WHERE status<>'excluded' AND "
                              "json_extract(data,'$.file_identity')=?",
                              {item.at("file_identity")});
        if (previous.size() == 1 && !fs::exists(path(previous[0].at("path").get<std::string>()))) {
            query("UPDATE songs SET path=? WHERE id=?", {item.at("path"), previous[0].at("id")});
            rows = std::move(previous);
        }
    }
    if (!rows.empty()) {
        const auto& old = rows[0];
        for (const auto& key :
             {"is_favorite", "lyrics_source_path", "lyrics_offset_ms", "artwork_path",
              "video_artwork_path", "portrait_video_artwork_path", "metadata_overridden"})
            if (old.contains(key))
                item[key] = old[key];
        if (old.value("metadata_overridden", false))
            for (const auto& key : {"title", "artist", "album", "album_artist", "year", "genre",
                                    "track_number", "track_total", "disc_number", "disc_total"})
                if (old.contains(key))
                    item[key] = old[key];
        item["id"] = old["id"];
        if (item.contains("artwork_path") && item["artwork_path"].is_string())
            item["cover_path"] = item["artwork_path"];
        save(item);
        if (old["status"] != "excluded")
            query("UPDATE songs SET status='active' WHERE id=?", {old["id"]});
    } else {
        query("INSERT INTO songs(path,data) VALUES(?,?)", {item.at("path"), item.dump()});
        item["id"] = sqlite3_last_insert_rowid(db_.get());
        save(item);
    }
    if (folder)
        query("INSERT OR IGNORE INTO song_folders VALUES(?,?)", {item.at("id"), *folder});
    return item;
}
Json Library::scan(bool refresh, bool restore, const std::atomic_bool& stopping) {
    const auto ignored =
        settings("ignored", Json{{"common", Json::array()}, {"music", Json::array()}});
    std::set<std::string> names;
    for (const auto& group : {"common", "music"})
        for (const auto& value : ignored.at(group)) {
            auto name = value.get<std::string>();
            std::ranges::transform(name, name.begin(), [](unsigned char c) {
                return static_cast<char>(std::tolower(c));
            });
            names.insert(name);
        }
    std::size_t scanned = 0, failed = 0;
    for (const auto& folder : query("SELECT id,path FROM folders ORDER BY id")) {
        const auto root = path(folder["path"]);
        std::set<std::string> found;
        std::error_code error;
        if (!fs::is_directory(root, error)) {
            emit_("library_scan_error",
                  {{"path", utf8(root)}, {"message", "Music directory is unavailable"}});
            ++failed;
            continue;
        }
        fs::recursive_directory_iterator iterator(
            root, fs::directory_options::skip_permission_denied, error),
            end;
        for (; iterator != end; iterator.increment(error)) {
            if (stopping.load())
                throw Error("CANCELLED", "Scan cancelled");
            if (error) {
                emit_("library_scan_error", {{"path", utf8(root)}, {"message", error.message()}});
                error.clear();
                ++failed;
                continue;
            }
            const auto file = iterator->path();
            if (iterator->is_symlink(error)) {
                if (iterator->is_directory(error))
                    iterator.disable_recursion_pending();
                continue;
            }
            if (iterator->is_directory(error)) {
                auto name = utf8(file.filename());
                std::ranges::transform(name, name.begin(), [](unsigned char c) {
                    return static_cast<char>(std::tolower(c));
                });
                if (names.contains(name))
                    iterator.disable_recursion_pending();
                continue;
            }
            if (!iterator->is_regular_file(error) || !Media::audioFile(file))
                continue;
            const auto canonical = fs::weakly_canonical(file, error);
            if (error)
                continue;
            const auto name = normal(canonical);
            found.insert(name);
            auto existing =
                songs("SELECT id,path,data,status FROM songs WHERE path=?", {utf8(canonical)});
            if (!existing.empty() && existing[0]["status"] == "excluded" && !restore)
                continue;
            try {
                const auto stamp = fs::last_write_time(canonical).time_since_epoch().count();
                const bool unchanged =
                    !existing.empty() && existing[0].value("file_stamp", std::int64_t{}) == stamp &&
                    existing[0].value("size", std::uintmax_t{}) == fs::file_size(canonical);
                auto item = unchanged && !refresh ? existing[0] : media_.metadata(canonical);
                item["file_stamp"] = stamp;
                item = transaction(
                    [&] { return upsert(std::move(item), folder["id"].get<std::int64_t>()); });
                if (restore)
                    query("UPDATE songs SET status='active' WHERE id=?", {item.at("id")});
                ++scanned;
            } catch (const std::exception& exception) {
                ++failed;
                emit_("library_scan_error", {{"path", utf8(file)}, {"message", exception.what()}});
            }
        }
        const auto registered = songs("SELECT s.id,s.path,s.data,s.status FROM songs s JOIN "
                                      "song_folders f ON s.id=f.song_id WHERE f.folder_id=?",
                                      {folder["id"]});
        for (const auto& item : registered)
            if (item["status"] != "excluded" && !found.contains(normal(path(item["path"])))) {
                if (!fs::exists(path(item["path"])))
                    query("UPDATE songs SET status='missing' WHERE id=?", {item["id"]});
                else
                    query("DELETE FROM song_folders WHERE song_id=? AND folder_id=?",
                          {item["id"], folder["id"]});
            }
    }
    query("UPDATE songs SET status='archived' WHERE status='active' AND NOT EXISTS(SELECT 1 FROM "
          "song_folders f WHERE f.song_id=songs.id) AND path NOT LIKE 'online://%'");
    emit_("library_scan_complete", {{"scanned", scanned}, {"failed", failed}});
    if (refresh)
        return nullptr;
    return songs("SELECT * FROM library_songs ORDER BY id");
}
// Keep the song ID for listening statistics. Removing membership must not erase past plays.
void Library::clearLocalMemberships(Json& item) {
    const auto& id = item.at("id");
    if (item.value("is_favorite", false)) {
        feedback(item.at("path"), "unfavorite");
        item["is_favorite"] = false;
        save(item);
    }
    query("UPDATE playlists SET updated_at=? WHERE id IN "
          "(SELECT playlist_id FROM playlist_items WHERE song_id=?)",
          {now(), id});
    query("DELETE FROM playlist_items WHERE song_id=?", {id});
    query("DELETE FROM queue WHERE song_id=?", {id});
}
// An artist loved from the library goes once the user removes their last song there. A song that a
// scan misses may come back to its folder, so it still counts. One loved online stays.
void Library::forgetArtists(const std::set<std::string>& names) {
    std::set<std::u16string> removed;
    for (const auto& name : names)
        removed.insert(artistKey(name));
    std::multimap<std::u16string, Json> lost;
    if (!removed.empty())
        for (const auto& row : query("SELECT name FROM favorite_artists WHERE artist_id IS NULL"))
            if (auto key = artistKey(row.at("name").get<std::string>()); removed.contains(key))
                lost.emplace(std::move(key), row.at("name"));
    if (lost.empty())
        return;
    for (const auto& row :
         query("SELECT DISTINCT coalesce(json_extract(data,'$.artist'),'') AS name FROM songs "
               "WHERE id IN (SELECT id FROM library_songs) OR (status='missing' AND id IN (SELECT "
               "song_id FROM song_folders))"))
        lost.erase(artistKey(row.at("name").get<std::string>()));
    for (const auto& [key, name] : lost)
        query("DELETE FROM favorite_artists WHERE name=?", {name});
}
void Library::validPlaylist(std::int64_t id, bool requireEditable) {
    if (query("SELECT id FROM playlists WHERE id=?", {id}).empty())
        throw Error("NOT_FOUND", "Playlist does not exist");
    // Generated mixes use JSON array keys and remain editable local copies.
    if (requireEditable &&
        !query("SELECT 1 FROM playlist_sources WHERE playlist_id=? AND source NOT LIKE '[%'", {id})
             .empty())
        throw Error("INVALID_INPUT", "Online playlist is read-only");
}
std::uint64_t Library::historyRevision() { return historyRevisionCounter().load(); }
bool Library::historyEnabled() { return settings("history_enabled", true).get<bool>(); }
void Library::feedback(const std::string& mediaPath, std::string_view type,
                       const Json& contextRef) {
    if (!historyEnabled())
        return;
    query("INSERT INTO feedback_events(song_id,media_path,type,context_ref,created_at,context) "
          "VALUES("
          "(SELECT id FROM songs WHERE path=?),?,?,?,?,?)",
          {mediaPath, mediaPath, type, contextRef, nowMs(), interaction_.dump()});
}
void Library::setDisliked(const Json& item, bool disliked) {
    const auto old =
        query("SELECT disliked FROM song_preferences WHERE song_id=?", {item.at("id")});
    if ((!old.empty() && old[0].at("disliked").get<int>() == 1) == disliked)
        return;
    const auto stamp = nowMs();
    query("INSERT INTO song_preferences(song_id,disliked,disliked_at,updated_at) VALUES(?,?,?,?) "
          "ON CONFLICT(song_id) DO UPDATE SET disliked=excluded.disliked,"
          "disliked_at=excluded.disliked_at,updated_at=excluded.updated_at",
          {item.at("id"), disliked, disliked ? Json(stamp) : Json{}, stamp});
    feedback(item.at("path"), disliked ? "dislike" : "undislike");
}
// Home impressions and clicks in a source of created_at, type and data, per target and local day.
std::string homeActivity(std::string_view source) {
    return std::format(R"sql(
        SELECT target, local_day, clicked OR target IS current_path AS engaged,
               max(created_at) AS last_at
        FROM (
            SELECT created_at, json_extract(data,'$.target') AS target,
                   date(created_at/1000 + coalesce(json_extract(data,'$.tz_offset_min'),0)*60,
                        'unixepoch') AS local_day,
                   json_extract(data,'$.position') AS position,
                   json_extract(data,'$.media_path') AS current_path,
                   type='operation' AS clicked
            FROM ({})
            WHERE (json_extract(data,'$.overlay') IN ('personal_playlist','personal_grid')
                   OR (json_extract(data,'$.page')='home' AND json_extract(data,'$.overlay') IS NULL))
              AND ((type='exposure' AND json_extract(data,'$.phase')='end'
                    AND json_extract(data,'$.visible_ms')>=1000)
                   OR (type='operation' AND json_extract(data,'$.method')='content.click'))
        )
        WHERE typeof(target)='text' AND local_day IS NOT NULL
          -- Queue rows have no position. Only cards qualify without a row position.
          AND (clicked OR position IS NOT NULL OR target GLOB 'mix:*' OR target GLOB 'station:*'
               OR target GLOB 'artist:*' OR target GLOB 'album:*' OR target GLOB '*:album:*')
        GROUP BY 1,2,3
    )sql",
                       source);
}
constexpr std::string_view mergeHomeActivity =
    " ON CONFLICT(target,local_day,engaged) DO UPDATE SET last_at=max(last_at,excluded.last_at)";
// Impressions used to be kept as raw events. Summarise the recent ones once, for the first profile.
void Library::importHomeActivity(std::int64_t since) {
    if (settings("home_activity_imported", false).get<bool>())
        return;
    // Do the expensive JSON scan without holding the writer lock.
    const auto rows = query(homeActivity("SELECT created_at,type,data FROM activity_events "
                                         "INDEXED BY activity_events_time WHERE created_at>=?"),
                            {since});
    transaction([&] {
        // Clearing the history during the scan makes these rows obsolete.
        if (settings("home_activity_imported", false).get<bool>())
            return Json{};
        for (const auto& row : rows)
            query(std::format("INSERT INTO home_activity VALUES(?,?,?,?){}", mergeHomeActivity),
                  {row.at("target"), row.at("local_day"), row.at("engaged"), row.at("last_at")});
        setting("home_activity_imported", true);
        return Json{};
    });
}
Json Library::history(std::string_view method, const Json& a) {
    // Context and trigger come from the renderer; validate them before they reach the tables.
    const auto origin = [&](const Json& info) {
        const auto type = info.value("context_type", Json{});
        return std::pair{type.is_null() ? type : Json(oneOf(type, contexts, "context")),
                         boundedText(info.value("context_ref", Json{}), 512)};
    };
    if (method == "history.getSettings")
        return Json{{"enabled", historyEnabled()},
                    {"epoch", std::format("{}:{}", coreRun, historyRevision())}};
    if (method == "history.setEnabled") {
        const auto enabled = a.at("enabled").get<bool>();
        if (enabled == historyEnabled())
            return nullptr;
        setting("history_enabled", enabled);
        // Announced after the setting is committed: the audio thread then stops the listen in
        // progress, or starts a new one, on its next tick.
        ++historyRevisionCounter();
        return nullptr;
    }
    if (method == "history.clear") {
        // History only: favourites, dislikes, playlists and the queue are current state.
        transaction([&] {
            for (const auto* table :
                 {"play_events", "playback_errors", "feedback_events", "search_interactions",
                  "activity_events", "song_snapshots", "home_activity"})
                query(std::format("DELETE FROM {}", table));
            setting("home_activity_imported", true);
            return Json{};
        });
        ++historyRevisionCounter();
        return nullptr;
    }
    if (method == "history.recordActivity" || method == "history.recordActivityBatch") {
        if (!historyEnabled() || a.at("epoch") != std::format("{}:{}", coreRun, historyRevision()))
            return false;
        const auto insert = [&](const Json& event) {
            const auto& data = event.at("data");
            if (!data.is_object() || data.dump().size() > 262144)
                throw Error("INVALID_INPUT", "Invalid activity data");
            const auto id = boundedText(event.at("event_id"), 160);
            if (!id.is_string() || id.get<std::string>().empty())
                throw Error("INVALID_INPUT", "Invalid activity id");
            const auto type = oneOf(event.at("type"),
                                    std::array<std::string_view, 4>{"operation", "exposure",
                                                                    "search", "recommendation"},
                                    "activity type");
            const auto now = nowMs();
            query(std::format("INSERT INTO home_activity {}{}",
                              homeActivity("SELECT ? AS created_at,? AS type,? AS data"),
                              mergeHomeActivity),
                  {now, type, data.dump()});
            // Only the daily summary of impressions is kept.
            if (type == "exposure")
                return;
            query("INSERT OR IGNORE INTO activity_events(event_id,run_id,created_at,type,data) "
                  "VALUES(?,?,?,?,?)",
                  {id, coreRun, now, type, data.dump()});
        };
        if (method == "history.recordActivity")
            insert(a);
        else {
            const auto& events = a.at("events");
            if (!events.is_array() || events.size() > 64 || events.dump().size() > 1048576)
                throw Error("INVALID_INPUT", "Invalid activity batch");
            transaction([&] {
                for (const auto& event : events)
                    insert(event);
                return Json{};
            });
        }
        return true;
    }
    if (method == "history.export") {
        return transaction([&] {
            auto result = Json{{"exported_at", nowMs()}, {"schema_version", 5}};
            for (const auto* table :
                 {"play_events", "playback_errors", "feedback_events", "song_preferences",
                  "search_interactions", "play_event_outcomes", "song_play_stats",
                  "activity_events", "home_activity", "song_snapshots", "play_observations",
                  "playlists", "playlist_items", "local_lyrics"})
                result[table] = query(std::format("SELECT * FROM {}", table));
            result["songs"] = query(
                "SELECT id,path,status,data,json_extract(data,'$.is_favorite') AS "
                "is_favorite,json_extract(data,'$.online') AS online,json_extract(data,'$.title') "
                "AS title,json_extract(data,"
                "'$.artist') AS artist,json_extract(data,'$.album') AS album,json_extract(data,"
                "'$.album_artist') AS album_artist,json_extract(data,'$.genre') AS genre,"
                "json_extract(data,'$.year') AS year,json_extract(data,'$.duration') AS duration "
                "FROM songs");
            return result;
        });
    }
    if (method == "history.recommendationProfile") {
        // Use the recorded local date for yearly mixes, even after a time zone change.
        const auto online = a.at("online").get<bool>();
        const auto enabled = historyEnabled();
        auto listens = Json::array();
        auto ignored = Json::array();
        if (enabled) {
            const auto now = nowMs();
            // Decay each play before aggregation. Keep raw totals for yearly mixes and statistics.
            listens = query(R"sql(
                WITH events AS (
                    SELECT e.song_id, e.started_at, e.listened_ms, o.counted, o.skipped,
                           strftime('%Y',e.started_at/1000+e.tz_offset_min*60,'unixepoch') AS year,
                           max(0, ? - e.started_at)/86400000.0 AS days,
                           e.trigger='select' AS chosen, e.end_reason IS 'completed' AS completed,
                           CASE WHEN e.duration_ms>0 THEN min(1.0,1.0*e.listened_ms/e.duration_ms)
                                ELSE 0 END AS fraction,
                           CASE WHEN e.duration_ms>0 THEN min(30000,e.duration_ms/2.0)
                                ELSE 30000 END AS threshold
                    FROM play_events e JOIN play_event_outcomes o ON o.id=e.id
                    WHERE e.song_id IS NOT NULL
                ), weighted AS (
                    SELECT *, counted*(1+fraction+2*chosen+completed) AS interest
                    FROM events
                )
                SELECT song_id, year, sum(counted) AS plays, sum(skipped) AS skips,
                       sum(counted AND chosen) AS chosen, sum(counted AND completed) AS completed,
                       sum(listened_ms) AS listened_ms,
                       max(CASE WHEN counted THEN started_at ELSE 0 END) AS last,
                       max(CASE WHEN skipped THEN started_at ELSE 0 END) AS last_skip,
                       sum(interest*exp(-days/7)) AS recent,
                       sum(interest*exp(-days/180)) AS long_term,
                       sum(CASE WHEN skipped THEN (1.5-1.0*listened_ms/threshold)*exp(-days/30)
                                ELSE 0 END) AS skip_weight
                FROM weighted GROUP BY song_id, year
            )sql",
                            {now});
            const auto since = now - 14LL * 86400000;
            importHomeActivity(since);
            ignored = query(R"sql(
                SELECT target, count(*) AS misses FROM home_activity
                WHERE last_at >= ?1 AND target NOT IN (SELECT media_path FROM play_events
                                     WHERE started_at >= ?1 AND listened_ms > 0)
                GROUP BY target
                HAVING max(engaged)=0 AND count(*)>=3
            )sql",
                            {since});
        }
        auto items = songs("SELECT id,path,data,status FROM songs WHERE status='active' AND "
                           "(path NOT LIKE 'online://%' OR (? AND (id IN (SELECT song_id FROM "
                           "online_library) OR json_extract(data,'$.is_favorite')=1 OR "
                           "id IN (SELECT song_id FROM playlist_items) OR (? AND id IN "
                           "(SELECT song_id FROM play_events))))) ORDER BY id",
                           {online, enabled});
        return Json{{"songs", std::move(items)},
                    {"listens", std::move(listens)},
                    {"ignored", std::move(ignored)},
                    {"members", query("SELECT DISTINCT playlist_id,song_id FROM playlist_items")}};
    }
    if (method == "history.listeningHours") {
        // Ranges and hours use the local wall clock recorded with each listen.
        return Json{
            {"first", query("SELECT min(started_at+tz_offset_min*60000) AS first FROM play_events")
                          .at(0)
                          .at("first")},
            {"hours",
             query("SELECT (started_at+tz_offset_min*60000)/3600000 AS hour,sum(listened_ms) AS "
                   "listened_ms FROM play_events WHERE started_at+tz_offset_min*60000>=? AND "
                   "started_at+tz_offset_min*60000<? GROUP BY hour ORDER BY hour",
                   {a.at("from"), a.at("to")})}};
    }
    if (method == "history.songStats") {
        // One aggregate pass for all songs; plays and skips follow play_event_outcomes.
        // The range uses the same wall clock as history.listeningHours.
        std::map<std::int64_t, Json> stats;
        for (auto& row :
             query("SELECT e.song_id,sum(o.counted) AS play_count,count(*) AS listen_count,"
                   "sum(e.listened_ms) AS listened_ms,sum(o.skipped) AS skip_count,"
                   "sum(e.end_reason='completed') AS completed_count FROM play_events e JOIN "
                   "play_event_outcomes o ON o.id=e.id WHERE e.song_id IS NOT NULL AND "
                   "e.started_at+e.tz_offset_min*60000>=? AND e.started_at+e.tz_offset_min*60000<? "
                   "GROUP BY e.song_id",
                   {a.at("from"), a.at("to")})) {
            const auto songId = row.at("song_id").get<std::int64_t>();
            row.erase("song_id");
            stats.emplace(songId, std::move(row));
        }
        auto result = Json::array();
        for (auto& item : songs("SELECT id,path,data,status FROM songs WHERE id IN (SELECT "
                                "song_id FROM play_events) ORDER BY id")) {
            const auto found = stats.find(item.at("id").get<std::int64_t>());
            if (found == stats.end())
                continue;
            item["stats"] = std::move(found->second);
            result.push_back(std::move(item));
        }
        return result;
    }
    // Marked songs are identified by path, which online tracks share before they get an ID.
    const auto dislikedSongs = [&] {
        return songs("SELECT s.id,s.path,s.data,s.status FROM songs s JOIN song_preferences p ON "
                     "p.song_id=s.id WHERE p.disliked=1 ORDER BY p.disliked_at DESC");
    };
    if (method == "history.getDisliked") {
        auto paths = Json::array();
        for (const auto& item : dislikedSongs())
            paths.push_back(item.at("path"));
        return paths;
    }
    if (method == "history.clearDisliked")
        return transaction([&] {
            for (const auto& item : dislikedSongs())
                setDisliked(item, false);
            return Json{};
        });
    if (method == "history.setDisliked")
        return transaction([&] {
            const auto item = song(a.at("id"));
            const auto disliked = a.at("disliked").get<bool>();
            if (disliked && item.value("is_favorite", false))
                throw Error("INVALID_INPUT", "A loved song cannot be suggested less");
            setDisliked(item, disliked);
            return Json(disliked);
        });
    if (method == "history.dislikedSongs")
        return dislikedSongs();
    if (method == "history.recordQueue")
        return transaction([&] {
            const auto type = a.at("type").get<std::string>();
            if (type != "queue_add" && type != "queue_remove")
                throw Error("INVALID_INPUT", "Invalid queue feedback");
            for (const auto& item : a.at("paths"))
                feedback(boundedText(item, 4096).get<std::string>(), type);
            return Json{};
        });
    if (method == "history.recordSearch") {
        if (!historyEnabled())
            return nullptr;
        const auto scope = a.at("scope").get<std::string>();
        const auto action = a.at("action").get<std::string>();
        if ((scope != "local" && scope != "online") ||
            (action != "play" && action != "open_detail"))
            throw Error("INVALID_INPUT", "Invalid search interaction");
        query("INSERT INTO search_interactions(query,scope,action,target_ref,position,"
              "result_count,created_at) VALUES(?,?,?,?,?,?,?)",
              {boundedText(a.at("query"), 512), scope, action,
               boundedText(a.value("target_ref", Json{}), 512), a.value("position", Json{}),
               a.value("result_count", Json{}), nowMs()});
        return sqlite3_last_insert_rowid(db_.get());
    }
    if (method == "history.recordPlaybackError") {
        if (!historyEnabled())
            return nullptr;
        const auto& info = a.at("history");
        const auto [type, ref] = origin(info);
        // One row per playback request: whichever layer reports first wins.
        query("INSERT OR IGNORE INTO playback_errors(run_id,session_id,song_id,media_path,"
              "occurred_at,error_code,message,trigger,context_type,context_ref) VALUES(?,?,"
              "(SELECT id FROM songs WHERE path=?),?,?,?,?,?,?,?)",
              {coreRun, a.at("session"), a.at("path"), a.at("path"), nowMs(), a.at("code"),
               boundedText(a.at("message"), 4096), oneOf(info.at("trigger"), triggers, "trigger"),
               type, ref});
        return nullptr;
    }
    // The methods below are used by the native audio thread only.
    if (method == "history.beginListen") {
        if (!historyEnabled())
            return nullptr;
        const auto& info = a.at("history");
        const auto [type, ref] = origin(info);
        const auto stamp = nowMs();
        query("INSERT INTO play_events(run_id,session_id,song_id,media_path,started_at,ended_at,"
              "tz_offset_min,start_position_ms,max_position_ms,listened_ms,duration_ms,seek_count,"
              "pause_count,trigger,context_type,context_ref,user_queued,shuffle,repeat_mode) "
              "VALUES(?,?,(SELECT id FROM songs WHERE path=?),?,?,?,?,?,?,?,?,0,0,?,?,?,?,?,?)",
              {coreRun, a.at("session"), a.at("path"), a.at("path"), stamp, stamp,
               tzOffsetMinutes(), a.at("start_position_ms"), a.at("start_position_ms"),
               a.at("listened_ms"), a.at("duration_ms"),
               oneOf(info.at("trigger"), triggers, "trigger"), type, ref,
               info.at("user_queued").get<bool>(), info.at("shuffle").get<bool>(),
               oneOf(info.at("repeat_mode"), repeatModes, "repeat mode")});
        const auto row = sqlite3_last_insert_rowid(db_.get());
        const auto metadata = query("SELECT data FROM songs WHERE path=?", {a.at("path")});
        query("UPDATE play_events SET details=? WHERE id=?",
              {Json{{"origin", info.value("origin", Json{})},
                    {"song_snapshot", metadata.empty()
                                          ? Json{}
                                          : recommendationMetadata(Json::parse(
                                                metadata[0].at("data").get<std::string>()))}}
                   .dump(),
               row});
        return row;
    }
    // Confirmation enriches an existing listen; it never creates or reopens one.
    if (method == "history.updateListenContext") {
        const auto& info = a.at("history");
        const auto [type, ref] = origin(info);
        query(
            "UPDATE play_events SET trigger=?,context_type=?,context_ref=?,user_queued=?,shuffle=?,"
            "repeat_mode=?,details=json_patch(details,?) WHERE run_id=? AND session_id=?",
            {oneOf(info.at("trigger"), triggers, "trigger"), type, ref,
             info.at("user_queued").get<bool>(), info.at("shuffle").get<bool>(),
             oneOf(info.at("repeat_mode"), repeatModes, "repeat mode"),
             Json{{"origin", info.value("origin", Json{})}}.dump(), coreRun, a.at("session")});
        return nullptr;
    }
    if (method == "history.updateListen") {
        Json notification;
        const auto updated = transaction([&] {
            const auto before =
                query("SELECT o.counted FROM play_events e JOIN play_event_outcomes "
                      "o ON o.id=e.id WHERE e.id=? AND e.end_reason IS NULL",
                      {a.at("id")});
            if (before.empty())
                return Json(false);
            auto details = a.value("details", Json::object());
            for (const auto* key : {"controls", "segments"}) {
                if (details.contains(key)) {
                    for (const auto& observation : details.at(key))
                        query("INSERT OR IGNORE INTO play_observations VALUES(?,?,?,?)",
                              {a.at("id"), key, observation.at("sequence"), observation.dump()});
                    details.erase(key);
                }
            }
            const auto reason = a.value("end_reason", Json{});
            // A closed row is final: neither a later checkpoint nor a late close may rewrite it.
            query("UPDATE play_events SET ended_at=?,listened_ms=?,max_position_ms=?,seek_count=?,"
                  "pause_count=?,details=json_patch(details,?),end_reason=? WHERE id=? AND "
                  "end_reason "
                  "IS NULL",
                  {nowMs(), a.at("listened_ms"), a.at("max_position_ms"), a.at("seek_count"),
                   a.at("pause_count"), details.dump(),
                   reason.is_null() ? reason : Json(oneOf(reason, endReasons, "end reason")),
                   a.at("id")});
            // Notify once when a checkpoint first counts, then with the final listening outcome.
            if ((reason.is_null() && before[0].at("counted") == 0) ||
                (!reason.is_null() && reason != "history_off" && reason != "app_exit")) {
                const auto rows = query(
                    "SELECT e.media_path,e.listened_ms,e.duration_ms,e.end_reason,o.skipped,"
                    "CASE WHEN e.context_type='recent' AND NOT e.user_queued THEN e.context_ref "
                    "END AS recommendation_ref FROM "
                    "play_events e JOIN play_event_outcomes o ON o.id=e.id WHERE e.id=? AND "
                    "(o.counted OR o.skipped)",
                    {a.at("id")});
                if (!rows.empty())
                    notification = rows[0];
            }
            return Json(true);
        });
        if (!notification.is_null())
            emit_("history:listen-updated", notification);
        return updated;
    }
    if (method == "history.expire") {
        // Removes one small batch, so other connections never wait long for the writer lock.
        // Decisions stay, so listens can be compared by algorithm version. The songs that older
        // versions logged for each decision expire with the other activity detail.
        constexpr auto day = 86400000LL;
        const auto month = nowMs() - 30 * day;
        std::int64_t removed = 0;
        const auto expire = [&](std::string_view sql, std::int64_t before) {
            query(sql, {before});
            removed += sqlite3_changes(db_.get());
        };
        expire("DELETE FROM activity_events WHERE rowid IN (SELECT rowid FROM activity_events "
               "WHERE created_at<? AND (type<>'recommendation' OR "
               "json_extract(data,'$.phase') IS NOT 'decision') LIMIT 1000)",
               month);
        expire("DELETE FROM play_observations WHERE rowid IN (SELECT o.rowid FROM "
               "play_observations o JOIN play_events e ON e.id=o.play_event_id "
               "WHERE e.started_at<? LIMIT 1000)",
               month);
        expire("DELETE FROM home_activity WHERE last_at<?", nowMs() - 365 * day);
        return removed;
    }
    if (method == "history.recoverListens") {
        // Rows still open belong to a run that never shut down: keep the last checkpoint.
        query("UPDATE play_events SET end_reason='unknown' WHERE end_reason IS NULL");
        return nullptr;
    }
    throw Error("UNSUPPORTED", "Unknown history operation");
}
Json Library::playlists(bool includeOnline) {
    return query(
        "SELECT p.*, (SELECT count(*) FROM playlist_items i JOIN songs s ON s.id=i.song_id WHERE "
        "i.playlist_id=p.id AND s.status='active' AND (? OR s.path NOT LIKE 'online://%')) "
        "AS song_count,src.source FROM playlists p LEFT JOIN playlist_sources src ON "
        "src.playlist_id=p.id ORDER BY p.id",
        {includeOnline});
}
std::size_t Library::addPlaylistSongs(std::int64_t playlist, const Json& ids, bool addToLibrary,
                                      bool syncing) {
    std::size_t added = 0;
    const auto ref = std::format("playlist:{}", playlist);
    for (const auto& songId : ids) {
        const auto item = song(songId);
        if (item.at("status") != "active")
            continue;
        query("INSERT INTO playlist_items(playlist_id,song_id,position,added_at) SELECT "
              "?,?,coalesce(max(position)+1,0),? FROM playlist_items WHERE playlist_id=?",
              {playlist, songId, nowMs(), playlist});
        if (addToLibrary && item.contains("online"))
            query("INSERT OR IGNORE INTO online_library VALUES(?)", {songId});
        if (!syncing)
            feedback(item.at("path"), "playlist_add", ref);
        ++added;
    }

    if (!added)
        throw Error("NOT_FOUND", "No available songs to add");
    return added;
}
Json Library::playlistSongs(std::int64_t id) {
    validPlaylist(id);
    return songs(
        "SELECT s.id,s.path,s.data,s.status,i.id AS unique_id FROM playlist_items i JOIN songs s "
        "ON s.id=i.song_id WHERE i.playlist_id=? AND s.status='active' ORDER BY i.position,i.id",
        {id});
}
Json Library::dispatch(std::string_view method, const Json& a, const std::atomic_bool& stopping) {
    interaction_ = a.is_object() ? a.value("interaction", Json::object()) : Json::object();
    try {
        Json operation = interaction_;
        bool collect = false;
        if (!operation.empty()) {
            try {
                collect = method != "history.recordQueue" && historyEnabled();
                if (collect) {
                    for (const auto* key : {"id", "songId", "playlistId", "folder"})
                        if (a.contains(key))
                            operation[key] = a.at(key);
                    for (const auto* key : {"ids", "songIds", "uniqueIds"})
                        if (a.contains(key))
                            operation["target_count"] = a.at(key).size();
                    if (method == "library.batchDeleteSongs")
                        operation["target_ids"] = a.at("ids");
                }
                if (collect && method == "library.deletePlaylist") {
                    operation["before"] = {
                        {"playlist", query("SELECT id,name,description FROM playlists WHERE id=?",
                                           {a.at("id")})},
                        {"members", query("SELECT song_id,position FROM playlist_items WHERE "
                                          "playlist_id=? ORDER BY position",
                                          {a.at("id")})}};
                }
            } catch (const std::exception& error) {
                emit_("history:error", {{"method", method}, {"message", error.what()}});
            }
        }
        auto result = dispatchImpl(method, a, stopping);
        if (collect) {
            try {
                query("INSERT OR IGNORE INTO activity_events(event_id,run_id,created_at,type,data) "
                      "VALUES(?,?,?,'operation',?)",
                      {operation.at("event_id"), coreRun, nowMs(), operation.dump()});
            } catch (const std::exception& error) {
                emit_("history:error", {{"method", method}, {"message", error.what()}});
            }
        }
        interaction_ = Json::object();
        return result;
    } catch (...) {
        interaction_ = Json::object();
        throw;
    }
}
Json Library::dispatchImpl(std::string_view method, const Json& a,
                           const std::atomic_bool& stopping) {
    const auto id = [&] { return a.at("id").get<std::int64_t>(); };
    if (method == "history.recommendationProfile") {
        // A clear or a history switch on the library queue invalidates an in-flight profile.
        for (;;) {
            const auto revision = historyRevision();
            auto profile = history(method, a);
            if (revision == historyRevision() || stopping.load())
                return profile;
        }
    }
    if (method.starts_with("history."))
        return history(method, a);
    if (method == "file.coverThumbnail")
        return utf8(media_.coverThumbnail(path(a.at("path")), a.at("size").get<unsigned>()));
    if (method == "file.metadata" || method == "file.originalMetadata") {
        const auto file = fs::weakly_canonical(path(a.at("path")));
        if (method == "file.originalMetadata")
            return media_.metadata(file);
        auto existing = songs("SELECT id,path,data,status FROM songs WHERE path=?", {utf8(file)});
        return existing.empty() || existing[0].at("status") != "active" ? media_.metadata(file)
                                                                        : existing[0];
    }
    if (method == "file.readText")
        return Media::text(path(a.at("path")));
    if (method == "file.readFolder") {
        const auto folder = path(a.at("folder"));
        if (!fs::is_directory(folder))
            throw Error("NOT_FOUND", "Folder does not exist");
        auto result = Json::array();
        for (const auto& entry : fs::directory_iterator(folder))
            if (entry.is_regular_file() && Media::audioFile(entry.path()))
                result.push_back(media_.metadata(entry.path()));
        return result;
    }
    // The audio thread reads loudness, so a lookup never writes: a row measured from replaced
    // content is ignored here and overwritten by the next measurement.
    if (method == "loudness.get") {
        const auto key = a.at("key").get<std::string>();
        const auto stamp = loudnessStamp(key);
        const auto rows = query("SELECT lufs,peak,stamp FROM loudness WHERE key=?", {key});
        if (!rows.empty() && rows[0].at("stamp") == stamp && !rows[0].at("lufs").is_null())
            return Json{{"lufs", rows[0].at("lufs")},
                        {"peak", rows[0].at("peak")},
                        {"measured", true},
                        {"stamp", stamp}};
        // Until measured, a track is assumed as loud as the rest of the library. Each online
        // source counts once, by its last-written version (highest rowid), and the track's own
        // source not at all; rtrim cuts a key back to its last '@'.
        const auto typical =
            query("SELECT sum(total)/sum(n) AS lufs FROM ("
                  "SELECT sum(lufs) AS total,count(*) AS n FROM loudness WHERE lufs IS NOT NULL "
                  "AND key<>?1 AND (key NOT LIKE 'online://%' OR instr(key,'@')=0) "
                  "UNION ALL SELECT sum(lufs),count(*) FROM (SELECT lufs,rowid AS written,"
                  "rtrim(key,replace(key,'@','')) AS source,max(rowid) OVER (PARTITION BY "
                  "rtrim(key,replace(key,'@',''))) AS latest FROM loudness WHERE lufs IS NOT NULL "
                  "AND key<>?1 AND key LIKE 'online://%' AND instr(key,'@')>0) "
                  "WHERE written=latest AND source<>?2)",
                  {key, loudnessSource(key)})[0]
                .at("lufs");
        return typical.is_null()
                   ? Json{{"stamp", stamp}}
                   : Json{{"lufs", typical}, {"peak", 0}, {"measured", false}, {"stamp", stamp}};
    }
    // A measurement carries the stamp its content had when measuring began; content replaced
    // since then is measured again instead of inheriting the old result.
    if (method == "loudness.set") {
        const auto key = a.at("key").get<std::string>();
        const auto stamp = a.at("stamp").get<std::string>();
        if (stamp != loudnessStamp(key))
            return false;
        // Replacing gives a rewritten row a new rowid, so rowid order is write order.
        query("INSERT OR REPLACE INTO loudness(key,lufs,peak,stamp) VALUES(?,?,?,?)",
              {key, a.at("lufs"), a.at("peak"), stamp});
        // Other versions are kept; only the last written shapes the typical level.
        return true;
    }
    // Called by the background loudness thread on its own schedule, apart from picking songs:
    // it checks every local measurement against its file.
    if (method == "loudness.cleanup") {
        // Measurements of local content since replaced, removed or made readable again leave the
        // typical level; their library songs become pending again. Online keys have no stamp.
        for (const auto& row :
             query("SELECT key,stamp FROM loudness WHERE key NOT LIKE 'online://%'")) {
            const auto key = row.at("key").get<std::string>();
            if (row.at("stamp") != loudnessStamp(key))
                query("DELETE FROM loudness WHERE key=? AND stamp=?", {key, row.at("stamp")});
        }
        return nullptr;
    }
    if (method == "loudness.pending") {
        // Online songs are measured from their prefetched download.
        auto rows = query("SELECT s.path FROM songs s LEFT JOIN loudness l ON l.key=s.path WHERE "
                          "s.status='active' AND l.key IS NULL AND s.path NOT LIKE 'online://%' "
                          "ORDER BY s.id LIMIT 16");
        for (auto& row : rows)
            row["stamp"] = loudnessStamp(row.at("path").get<std::string>());
        return rows;
    }
    if (method == "onlineLyrics.get" || method == "onlineLyrics.save") {
        const auto key = a.at("path").get<std::string>();
        const auto separator = key.find('/', 9);
        const auto host = key.substr(9, separator - 9);
        const auto songId =
            separator == std::string::npos ? std::string{} : key.substr(separator + 1);
        if (!key.starts_with("online://") ||
            (host != "qq" && host != "netease" && host != "kugou") || songId.empty() ||
            songId.size() > 160 || !std::ranges::all_of(songId, [](unsigned char c) {
                return std::isalnum(c) || c == '_' || c == '-' || c == ':';
            }))
            throw Error("INVALID_INPUT", "Invalid online song identity");
        if (method == "onlineLyrics.get") {
            const auto rows =
                query("SELECT lyrics_text,offset_ms FROM online_lyrics WHERE path=?", {key});
            return rows.empty() ? Json{}
                                : Json{{"lyrics_text", rows[0]["lyrics_text"]},
                                       {"lyrics_offset_ms", rows[0]["offset_ms"]}};
        }
        // A null override restores platform lyrics; an empty string deliberately clears them.
        const auto lyrics = a.value("lyrics", Json{});
        const auto offset = a.at("offset_ms").get<std::int64_t>();
        if ((!lyrics.is_null() &&
             (!lyrics.is_string() || lyrics.get<std::string>().size() > 4 * 1024 * 1024)) ||
            offset < -5000 || offset > 5000)
            throw Error("INVALID_INPUT", "Invalid online lyrics or offset");
        query("INSERT INTO online_lyrics(path,lyrics_text,offset_ms) VALUES(?,?,?) ON "
              "CONFLICT(path) DO UPDATE SET lyrics_text=excluded.lyrics_text,"
              "offset_ms=excluded.offset_ms",
              {key, lyrics, offset});
        return Json{};
    }
    if (method == "stream.details")
        return media_.streamDetails(a.at("url").get<std::string>());
    if (method == "lyrics.getCustom") {
        const auto rows =
            query("SELECT lyrics_text FROM local_lyrics WHERE song_id=?", {a.at("id")});
        return rows.empty() ? Json(nullptr) : rows[0].at("lyrics_text");
    }
    if (method == "lyrics.saveIfMissing") {
        const auto text = a.at("lyrics").get<std::string>();
        if (text.find_first_not_of(" \r\n\t") == std::string::npos || text.size() > 4 * 1024 * 1024)
            throw Error("INVALID_INPUT", "Invalid online lyrics");
        const auto file = fs::weakly_canonical(path(a.at("path")));
        const auto item = song(a.at("id"));
        if (fs::weakly_canonical(path(item.at("path"))) != file ||
            item.value("status", "") != "active")
            return false;
        if (!media_.lyrics(file).empty() || !Media::synchronizedLyrics(file).empty())
            return false;
        if (!Media::embeddedLyrics(file).empty())
            return false;
        return transaction([&] {
            auto current = song(a.at("id"));
            if (fs::weakly_canonical(path(current.at("path"))) != file ||
                current.value("status", "") != "active")
                return Json(false);
            const auto source = current.value("lyrics_source_path", Json{});
            if (source.is_string() &&
                source.get<std::string>().find_first_not_of(" \r\n\t") != std::string::npos)
                return Json(false);
            query("INSERT INTO local_lyrics VALUES(?,?) ON CONFLICT(song_id) DO NOTHING",
                  {current.at("id"), text});
            return Json(sqlite3_changes(db_.get()) != 0);
        });
    }
    if (method == "audio.lyrics") {
        const auto file = path(a.at("path"));
        const auto existing =
            query("SELECT l.lyrics_text,coalesce(json_extract(s.data,'$.lyrics_offset_ms'),0) AS "
                  "offset_ms "
                  "FROM songs s LEFT JOIN local_lyrics l ON l.song_id=s.id WHERE s.path=?",
                  {utf8(file)});
        const auto offset = existing.empty() ? Json(0) : existing[0].at("offset_ms");
        if (!existing.empty() && existing[0].at("lyrics_text").is_string())
            return Json{{"text", existing[0].at("lyrics_text")}, {"offset_ms", offset}};
        auto text = media_.lyrics(file);
        auto timed = Json::array();
        if (text.empty())
            timed = Media::synchronizedLyrics(file);
        if (text.empty() && timed.empty())
            text = Media::embeddedLyrics(file);
        return Json{{"text", text}, {"timed_lines", timed}, {"offset_ms", offset}};
    }
    if (method == "library.registerOnline") {
        auto item = a.at("song");
        item.erase("is_queue_item");
        item.erase("queue_context");
        item.erase("unique_id");
        const auto online = item.at("online");
        const auto provider = online.at("provider").get<std::string>();
        const auto onlineId = online.at("id").get<std::string>();
        if ((provider != "qq" && provider != "netease" && provider != "kugou") ||
            onlineId.empty() || onlineId.size() > 160 ||
            onlineId.find_first_not_of(
                "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-:") !=
                std::string::npos)
            throw Error("INVALID_INPUT", "Invalid online song");
        const auto identity = "online://" + provider + "/" + onlineId;
        return transaction([&] {
            auto old = songs("SELECT id,path,data,status FROM songs WHERE path=?", {identity});
            if (!old.empty()) {
                if (a.value("refresh", false)) {
                    auto updated = old[0];
                    for (const auto* key : {"title", "artist", "album", "duration", "online",
                                            "track_number", "disc_number"})
                        if (item.contains(key))
                            updated[key] = item[key];
                    if (updated.value("artwork_path", Json{}).is_null())
                        updated["cover_path"] = item.value("cover_path", Json{});
                    save(updated);
                    return updated;
                }
                if (old[0].value("artwork_path", Json{}).is_null()) {
                    const auto incomingCover = item.value("cover_path", Json{});
                    if (incomingCover.is_string() && !incomingCover.get<std::string>().empty() &&
                        old[0].value("cover_path", Json{}) != incomingCover) {
                        auto updated = old[0];
                        updated["cover_path"] = incomingCover;
                        if (updated.contains("online") && updated["online"].is_object())
                            updated["online"]["cover"] = incomingCover;
                        save(updated);
                        return updated;
                    }
                }
                return old[0];
            }
            item.erase("id");
            item["path"] = identity;
            item["is_favorite"] = false;
            query("INSERT INTO songs(path,data,status) VALUES(?,?,'active')",
                  {identity, item.dump()});
            // History recorded before the track was registered now belongs to it.
            const auto created = sqlite3_last_insert_rowid(db_.get());
            for (const auto* table : {"play_events", "playback_errors", "feedback_events"})
                query(std::format("UPDATE {} SET song_id=? WHERE media_path=? AND song_id IS NULL",
                                  table),
                      {created, identity});
            return songs("SELECT id,path,data,status FROM songs WHERE path=?", {identity})[0];
        });
    }
    if (method == "library.getFolders") {
        auto rows = query("SELECT id,path,created_at FROM folders ORDER BY id");
        for (auto& row : rows) {
            row["folder_type"] = "music";
            row["path"] = utf8(fs::weakly_canonical(path(row.at("path"))));
        }
        return rows;
    }
    if (method == "library.getLibrarySongs")
        return songs("SELECT * FROM library_songs ORDER BY id");
    // Grouped by the stored tags: the interface decides which spellings are one album.
    if (method == "library.getAlbumSongCounts")
        return query("SELECT json_extract(data,'$.album') AS album,"
                     "json_extract(data,'$.artist') AS artist,count(*) AS count FROM library_songs "
                     "WHERE ? OR path NOT LIKE 'online://%' GROUP BY 1,2",
                     {a.value("includeOnline", true)});
    if (method == "library.getOnlineLibraryEntries")
        return query("SELECT id,path FROM online_library JOIN songs ON id=song_id");
    if (method == "library.addOnlineSongs")
        return transaction([&] {
            for (const auto& songId : a.at("ids")) {
                if (!song(songId).contains("online"))
                    throw Error("INVALID_INPUT", "Expected an online song");
                query("INSERT OR IGNORE INTO online_library VALUES(?)", {songId});
            }
            return Json{};
        });
    if (method == "library.getSnapshotSongs") {
        const auto& paths = a.at("paths");
        if (!paths.is_array())
            throw Error("INVALID_INPUT", "Expected an array of song paths");
        return query(
            "SELECT path,json_extract(data,'$.title') AS title,"
            "json_extract(data,'$.artist') AS artist,json_extract(data,'$.album') AS album,"
            "json_extract(data,'$.cover_path') AS cover_path,"
            "json_extract(data,'$.embedded_cover_path') AS embedded_cover_path,"
            "json_extract(data,'$.artwork_path') AS artwork_path,"
            "json_extract(data,'$.video_artwork_path') AS video_artwork_path,"
            "json_extract(data,'$.portrait_video_artwork_path') AS portrait_video_artwork_path "
            "FROM songs WHERE status='active' AND path NOT LIKE 'online://%' AND "
            "path IN (SELECT value FROM json_each(?) WHERE type='text')",
            {paths.dump()});
    }
    if (method == "library.getArchivedSongs")
        return songs("SELECT id,path,data,status FROM songs WHERE status IN "
                     "('excluded','missing','archived') AND path NOT LIKE 'online://%'");
    if (method == "library.addFolder") {
        const auto folder = fs::weakly_canonical(path(a.at("folder")));
        if (!folder.is_absolute() || !fs::is_directory(folder))
            throw Error("NOT_FOUND", "Music directory does not exist");
        const auto old = query("SELECT id FROM folders WHERE path=?", {utf8(folder)});
        if (old.empty())
            query("INSERT INTO folders(path,created_at) VALUES(?,?)", {utf8(folder), now()});
        auto all = old.empty() ? scan(false, false, stopping)
                               : dispatch("library.getLibrarySongs", {}, stopping);
        auto excluded = Json::array();
        if (!old.empty())
            for (const auto& item :
                 songs("SELECT id,path,data,status FROM songs WHERE status='excluded' AND "
                       "substr(path,1,length(?1))=?1 COLLATE NOCASE",
                       {utf8(folder / "")}))
                if (fs::is_regular_file(path(item.at("path"))))
                    excluded.push_back(item);
        return Json{
            {"songs", all}, {"existing_folder", !old.empty()}, {"excluded_songs", excluded}};
    }
    if (method == "library.removeFolder")
        return transaction([&] {
            const auto target = normal(path(a.at("folder")));
            std::set<std::string> artists;
            for (const auto& folder : query("SELECT id,path FROM folders")) {
                if (normal(path(folder.at("path"))) != target)
                    continue;
                for (const auto& row :
                     query("SELECT DISTINCT coalesce(json_extract(s.data,'$.artist'),'') AS name "
                           "FROM songs s JOIN song_folders f ON s.id=f.song_id WHERE f.folder_id=? "
                           "AND s.status<>'excluded'",
                           {folder.at("id")}))
                    artists.insert(row.at("name").get<std::string>());
                query("DELETE FROM folders WHERE id=?", {folder.at("id")});
                // An excluded file may never have been scanned by a later overlapping root.
                const auto remaining = query("SELECT path FROM folders");
                for (const auto& item :
                     query("SELECT id,path FROM songs WHERE status='excluded' AND "
                           "substr(path,1,length(?1))=?1 COLLATE NOCASE",
                           {utf8(path(folder.at("path")) / "")})) {
                    const auto file = path(item.at("path"));
                    if (std::ranges::none_of(remaining, [&](const Json& root) {
                            const auto relative = file.lexically_relative(path(root.at("path")));
                            return !relative.empty() && *relative.begin() != "..";
                        }))
                        query("UPDATE songs SET status='missing' WHERE id=?", {item.at("id")});
                }
                break;
            }
            query("UPDATE songs SET status='missing' WHERE status<>'excluded' AND path NOT LIKE "
                  "'online://%' AND NOT "
                  "EXISTS(SELECT 1 FROM song_folders f WHERE f.song_id=songs.id)");
            forgetArtists(artists);
            return dispatch("library.getFolders", {}, stopping);
        });
    if (method == "library.scanLibrary" || method == "library.refreshLibrary")
        return scan(method == "library.refreshLibrary", a.value("forceRestore", false), stopping);
    if (method == "library.getScopedIgnoredDirNames")
        return settings("ignored", Json{{"common", Json::array()}, {"music", Json::array()}});
    if (method == "library.setScopedIgnoredDirNames") {
        const auto names = a.at("names");
        for (const auto& key : {"common", "music"})
            for (const auto& name : names.at(key))
                if (!name.is_string() ||
                    name.get<std::string>().find_first_of("/\\") != std::string::npos)
                    throw Error("INVALID_INPUT", "Ignore rules must be directory names");
        setting("ignored", names);
        return names;
    }
    if (method == "library.getIgnoredDirNames")
        return dispatch("library.getScopedIgnoredDirNames", {}, stopping).at("common");
    if (method == "library.setIgnoredDirNames") {
        auto names = dispatch("library.getScopedIgnoredDirNames", {}, stopping);
        names["common"] = a.at("names");
        return dispatch("library.setScopedIgnoredDirNames", {{"names", names}}, stopping)
            .at("common");
    }
    if (method == "library.search") {
        // SQLite's ASCII lower() cannot case-fold all Unicode scripts. LIKE still handles CJK
        // substrings.
        const auto term = a.at("query").get<std::string>();
        std::string pattern = "%";
        for (const char c : term) {
            if (c == '%' || c == '_' || c == '\\')
                pattern += '\\';
            pattern += c;
        }
        pattern += '%';
        return songs(
            "SELECT * FROM library_songs WHERE "
            "(json_extract(data,'$.title') LIKE ? ESCAPE '\\' OR json_extract(data,'$.artist') "
            "LIKE ? ESCAPE '\\' OR json_extract(data,'$.album') LIKE ? ESCAPE '\\') ORDER BY id",
            {pattern, pattern, pattern});
    }
    if (method == "library.deleteMissingSong") {
        auto item = song(id());
        if (item.contains("online") || item["status"] == "excluded" || item["status"] == "archived")
            return false;
        // A scan may have relocated the song while the playback dialog was open.
        const auto file = path(item.at("path"));
        if (normal(file) != normal(path(a.at("path"))) || fs::is_regular_file(file))
            return false;
        return transaction([&] {
            clearLocalMemberships(item);
            query("UPDATE songs SET status='missing' WHERE id=?", {id()});
            // Unlike a song that a scan misses, this one is not expected back.
            query("DELETE FROM song_folders WHERE song_id=?", {id()});
            forgetArtists({item.value("artist", "")});
            return Json(true);
        });
    }
    if (method == "library.deleteSong" || method == "library.batchDeleteSongs")
        return transaction([&] {
            const auto ids = method == "library.deleteSong" ? Json::array({id()}) : a.at("ids");
            std::set<std::string> artists;
            for (const auto& songId : ids) {
                auto item = song(songId);
                if (item.at("path").get_ref<const std::string&>().starts_with("online://")) {
                    if (query("DELETE FROM online_library WHERE song_id=? RETURNING song_id",
                              {songId})
                            .empty())
                        continue;
                    if (item.value("is_favorite", false)) {
                        feedback(item.at("path"), "unfavorite");
                        item["is_favorite"] = false;
                        save(item);
                    }
                } else {
                    clearLocalMemberships(item);
                    query("UPDATE songs SET status='excluded' WHERE id=?", {songId});
                    artists.insert(item.value("artist", ""));
                }
            }
            forgetArtists(artists);
            return Json{};
        });
    if (method == "library.restoreSong" || method == "library.restoreExcludedSongs")
        return transaction([&] {
            std::size_t restored = 0, missing = 0;
            const auto ids = method == "library.restoreSong" ? Json::array({id()}) : a.at("ids");
            for (const auto& songId : ids) {
                const auto item = song(songId);
                if (fs::is_regular_file(path(item.at("path")))) {
                    query("UPDATE songs SET status='active' WHERE id=?", {songId});
                    ++restored;
                } else
                    ++missing;
            }
            return Json{
                {"songs", songs()}, {"restored_count", restored}, {"missing_count", missing}};
        });
    if (method == "library.toggleFavorite" || method == "library.batchToggleFavorite")
        return transaction([&] {
            const auto ids =
                method == "library.batchToggleFavorite" ? a.at("ids") : Json::array({id()});
            bool favorite = false;
            for (const auto& songId : ids) {
                auto item = song(songId);
                if (item.at("status") != "active")
                    throw Error("NOT_FOUND", "Song is not in the library");
                favorite = method == "library.toggleFavorite" ? !item.value("is_favorite", false)
                                                              : a.at("isFavorite").get<bool>();
                if (item.value("is_favorite", false) != favorite) {
                    feedback(item.at("path"), favorite ? "favorite" : "unfavorite");
                    if (favorite && a.value("addToLibrary", true) && item.contains("online"))
                        query("INSERT OR IGNORE INTO online_library VALUES(?)", {songId});
                }
                // Loving a song withdraws any "suggest less" mark on it.
                if (favorite)
                    setDisliked(item, false);
                item["is_favorite"] = favorite;
                save(item);
            }
            return method == "library.toggleFavorite" ? Json(favorite) : Json{};
        });
    if (method == "library.getFavoritesDates")
        return query(
            "SELECT strftime('%Y-%m-%dT%H:%M:%fZ',min(CASE WHEN type='favorite' THEN "
            "created_at END)/1000.0,'unixepoch') AS created_at,"
            "strftime('%Y-%m-%dT%H:%M:%fZ',max(created_at)/1000.0,'unixepoch') AS updated_at,"
            "(SELECT strftime('%Y-%m-%dT%H:%M:%fZ',max(started_at)/1000.0,'unixepoch') "
            "FROM play_events WHERE context_type='playlist' AND context_ref='playlist:favorites') "
            "AS last_played_at FROM feedback_events WHERE type IN ('favorite','unfavorite')")[0];
    if (method == "library.getFavorites") {
        auto list = songs("SELECT id,path,data,status FROM songs WHERE status='active' AND "
                          "json_extract(data,'$.is_favorite')=1 ORDER BY id");
        if (a.value("sortOrder", "asc") == "desc")
            std::ranges::reverse(list);
        return list;
    }
    if (method == "library.getFavoriteArtists")
        return query("SELECT name,provider,artist_id AS id,cover FROM favorite_artists "
                     "ORDER BY rowid DESC");
    if (method == "library.setArtistFavorite") {
        if (a.at("isFavorite").get<bool>())
            query("INSERT OR REPLACE INTO favorite_artists VALUES(?,?,?,?)",
                  {a.at("name"), a.at("provider"), a.at("id"), a.at("cover")});
        else
            query("DELETE FROM favorite_artists WHERE name=?", {a.at("name")});
        return Json{};
    }
    // 静态封面（artwork_path）、方形动态封面（video_artwork_path）与竖版动态封面
    // （portrait_video_artwork_path）分别设置、互不覆盖。请求字段为 <类型>_source_path 与
    // remove_<类型>。新文件先复制一次，返回的函数再把改动应用到每首歌。
    static constexpr std::array artworkKinds{"artwork", "video_artwork", "portrait_video_artwork"};
    const auto artworkChange = [&](const Json& request) {
        struct Change {
            std::string field;
            Json source;
            bool remove;
        };
        std::vector<Change> changes;
        for (const std::string kind : artworkKinds) {
            const auto source = request.value(kind + "_source_path", Json{});
            changes.push_back(
                {kind + "_path",
                 source.is_string()
                     ? Json(utf8(kind == "artwork" ? media_.coverCopy(path(source))
                                                   : media_.videoCoverCopy(path(source))))
                     : Json{},
                 request.value("remove_" + kind, false)});
        }
        return [changes = std::move(changes)](Json& item) {
            for (const auto& change : changes) {
                if (!change.remove && change.source.is_null())
                    continue;
                item[change.field] = change.source;
                if (change.field == "artwork_path")
                    item["cover_path"] = change.source.is_null()
                                             ? item.value("embedded_cover_path", Json{})
                                             : change.source;
            }
        };
    };
    if (method == "library.updateSongDetails") {
        const auto request = a.at("request");
        const auto applyArtwork = artworkChange(request);
        return transaction([&] {
            auto item = song(request.at("id"));
            for (const auto& key : {"title", "artist", "album"})
                if (!request.at(key).is_string() || request.at(key).get<std::string>().empty())
                    throw Error("INVALID_INPUT", "Title, artist and album cannot be empty");
            const bool local = !item.at("path").get<std::string>().starts_with("online://");
            for (const auto& [key, value] : request.items()) {
                if (local && key == "lyrics_text") {
                    if (value.is_null())
                        query("DELETE FROM local_lyrics WHERE song_id=?", {item.at("id")});
                    else
                        query("INSERT INTO local_lyrics VALUES(?,?) ON CONFLICT(song_id) DO UPDATE "
                              "SET lyrics_text=excluded.lyrics_text",
                              {item.at("id"), value.get<std::string>()});
                } else if (key != "id" && key != "embedded_lyrics" &&
                           !key.ends_with("artwork_source_path") && !key.starts_with("remove_"))
                    item[key] = value;
            }
            applyArtwork(item);
            save(item);
            return item;
        });
    }
    if (method == "library.updateAlbumDetails")
        return transaction([&] {
            const auto request = a.at("request");
            const auto applyArtwork = artworkChange(request);
            for (const auto& update : request.at("updates")) {
                auto item = song(update.at("id"));
                for (const auto& [key, value] : update.items())
                    if (key != "id") {
                        if (key == "metadata_overridden")
                            item[key] = value;
                        else
                            item[key] = value.at("value");
                    }
                save(item);
            }
            auto result = Json::array();
            for (const auto& songId : request.at("ids")) {
                auto item = song(songId);
                applyArtwork(item);
                save(item);
                result.push_back(item);
            }
            return result;
        });
    if (method == "library.getPlaylists")
        return playlists(a.value("includeOnline", true));
    if (method == "library.createPlaylist") {
        const auto name = a.at("name").get<std::string>();
        if (name.empty())
            throw Error("INVALID_INPUT", "Playlist name cannot be empty");
        return transaction([&] {
            query("INSERT INTO playlists(name,cover_path,created_at,updated_at) VALUES(?,?,?,?)",
                  {name, a.value("cover", Json{}), now(), now()});
            const auto created = sqlite3_last_insert_rowid(db_.get());
            if (a.contains("source"))
                query("INSERT INTO playlist_sources(playlist_id,source) VALUES(?,?)",
                      {created, a.at("source")});
            if (a.contains("songIds"))
                addPlaylistSongs(created, a.at("songIds"), a.value("addToLibrary", false));
            return query("SELECT p.*, (SELECT count(*) FROM playlist_items WHERE playlist_id=p.id) "
                         "AS song_count FROM playlists p WHERE p.id=?",
                         {created})
                .at(0);
        });
    }
    if (method == "library.syncPlaylist")
        return transaction([&] {
            const auto playlist = id();
            const auto source = a.at("source").get<std::string>();
            if (source.starts_with('[') ||
                query("SELECT 1 FROM playlist_sources WHERE playlist_id=? AND source=?",
                      {playlist, source})
                    .empty())
                throw Error("INVALID_INPUT", "Playlist source changed");
            const auto& ids = a.at("songIds");
            query("DELETE FROM playlist_items WHERE playlist_id=?", {playlist});
            if (addPlaylistSongs(playlist, ids, false, true) != ids.size())
                throw Error("NOT_FOUND", "Incomplete online playlist");
            query("UPDATE playlists SET name=coalesce(nullif(trim(?),''),name),"
                  "cover_path=coalesce(nullif(trim(?),''),cover_path),updated_at=? WHERE id=?",
                  {a.value("name", Json{}), a.value("cover", Json{}), now(), playlist});
            return Json{};
        });
    if (method == "library.deletePlaylist") {
        validPlaylist(id());
        query("DELETE FROM playlists WHERE id=?", {id()});
        return nullptr;
    }
    if (method == "library.renamePlaylist" || method == "library.updatePlaylistInfo") {
        validPlaylist(id(), true);
        if (a.at("name").get<std::string>().empty())
            throw Error("INVALID_INPUT", "Playlist name cannot be empty");
        query("UPDATE playlists SET name=?,description=coalesce(?,description),updated_at=? WHERE "
              "id=?",
              {a.at("name"), a.value("description", Json{}), now(), id()});
        return nullptr;
    }
    if (method == "library.updatePlaylistCover") {
        validPlaylist(id(), true);
        const auto source = path(a.at("coverPath"));
        auto cover = Json{};
        if (!source.empty())
            cover = utf8(media_.coverCopy(source));
        query("UPDATE playlists SET cover_path=?,updated_at=? WHERE id=?", {cover, now(), id()});
        return nullptr;
    }
    if (method == "library.markPlaylistAsPlayed") {
        validPlaylist(id());
        query("UPDATE playlists SET last_played_at=? WHERE id=?", {now(), id()});
        return nullptr;
    }
    if (method == "library.getPlaylistSongs")
        return playlistSongs(id());
    if (method == "library.getPlaylistCoverPaths" || method == "library.getPlaylistCoverEntries") {
        validPlaylist(id());
        const auto withSortFields = method == "library.getPlaylistCoverEntries";
        const auto reversed = a.value("reversed", false);
        const auto rows = query(
            std::string("SELECT json_extract(s.data,'$.cover_path') AS cover_path") +
                (withSortFields ? ", coalesce(json_extract(s.data,'$.title'),'') AS title"
                                  ", coalesce(json_extract(s.data,'$.artist'),'') AS artist"
                                  ", coalesce(json_extract(s.data,'$.album'),'') AS album"
                                  ", coalesce(json_extract(s.data,'$.duration'),0) AS duration"
                                : "") +
                " FROM playlist_items i JOIN songs s ON s.id=i.song_id "
                "WHERE i.playlist_id=? AND s.status='active' AND (? OR s.path NOT LIKE "
                "'online://%') "
                "AND json_type(s.data,'$.cover_path')='text' AND "
                "json_extract(s.data,'$.cover_path')<>'' "
                "ORDER BY CASE WHEN ? THEN -i.position ELSE i.position END, "
                "CASE WHEN ? THEN -i.id ELSE i.id END",
            {id(), a.value("includeOnline", true), reversed, reversed});
        if (withSortFields)
            return rows;
        auto result = Json::array();
        std::set<std::string> seen;
        for (const auto& item : rows)
            if (seen.insert(item["cover_path"]).second) {
                result.push_back(item["cover_path"]);
                if (result.size() == 4)
                    break;
            }
        return result;
    }
    if (method == "library.addToPlaylist" || method == "library.batchAddToPlaylist")
        return transaction([&] {
            const auto playlist = a.at("playlistId").get<std::int64_t>();
            validPlaylist(playlist, true);
            const auto ids =
                method == "library.addToPlaylist" ? Json::array({a.at("songId")}) : a.at("songIds");
            const auto added = addPlaylistSongs(playlist, ids, a.value("addToLibrary", false));
            query("UPDATE playlists SET updated_at=? WHERE id=?", {now(), playlist});
            return method == "library.batchAddToPlaylist" ? Json(added) : Json{};
        });
    if (method == "library.removeFromPlaylist" || method == "library.batchRemoveFromPlaylist" ||
        method == "library.batchRemovePlaylistItems")
        return transaction([&] {
            const auto playlist = a.at("playlistId").get<std::int64_t>();
            validPlaylist(playlist, true);
            const auto ref = std::format("playlist:{}", playlist);
            const auto removed = [&](const Json& rows) {
                for (const auto& row : rows)
                    feedback(row.at("path"), "playlist_remove", ref);
            };
            if (method == "library.batchRemovePlaylistItems")
                for (const auto& item : a.at("uniqueIds")) {
                    removed(query("SELECT s.path FROM playlist_items i JOIN songs s ON "
                                  "s.id=i.song_id WHERE i.playlist_id=? AND i.id=?",
                                  {playlist, item}));
                    query("DELETE FROM playlist_items WHERE playlist_id=? AND id=?",
                          {playlist, item});
                }
            else {
                const auto ids = method == "library.removeFromPlaylist"
                                     ? Json::array({a.at("songId")})
                                     : a.at("songIds");
                for (const auto& songId : ids) {
                    removed(query("SELECT DISTINCT s.path FROM playlist_items i JOIN songs s ON "
                                  "s.id=i.song_id WHERE i.playlist_id=? AND i.song_id=?",
                                  {playlist, songId}));
                    query("DELETE FROM playlist_items WHERE playlist_id=? AND song_id=?",
                          {playlist, songId});
                }
            }
            query("UPDATE playlists SET updated_at=? WHERE id=?", {now(), playlist});
            return Json{};
        });
    if (method == "library.reorderPlaylistSongs")
        return transaction([&] {
            const auto playlist = a.at("playlistId").get<std::int64_t>();
            validPlaylist(playlist, true);
            const auto current =
                query("SELECT id FROM playlist_items WHERE playlist_id=? ORDER BY position,id",
                      {playlist});
            const auto& ids = a.at("songIds").get_ref<const Json::array_t&>();
            std::set<std::int64_t> expected, received;
            for (const auto& item : current)
                expected.insert(item.at("id").get<std::int64_t>());
            for (const auto& item : ids)
                received.insert(item.get<std::int64_t>());
            if (ids.size() != current.size() || expected != received)
                throw Error("INVALID_INPUT", "Playlist item IDs changed; reload before reordering");
            for (auto [i, id] : ids | std::views::enumerate)
                query("UPDATE playlist_items SET position=? WHERE playlist_id=? AND id=?",
                      {i, playlist, id});
            query("UPDATE playlists SET updated_at=? WHERE id=?", {now(), playlist});
            return Json{};
        });
    if (method == "library.savePlayQueue")
        return transaction([&] {
            for (const auto& songId : a.at("songIds"))
                song(songId);
            query("DELETE FROM queue");
            std::size_t index = 0;
            for (const auto& songId : a.at("songIds"))
                query("INSERT INTO queue(song_id,position) SELECT id,? FROM songs "
                      "WHERE id=? AND status='active'",
                      {index++, songId});
            return Json{};
        });
    if (method == "library.getPlayQueue")
        return songs("SELECT s.id,s.path,s.data,s.status,q.id AS unique_id FROM queue q JOIN songs "
                     "s ON s.id=q.song_id WHERE s.status='active' ORDER BY q.position");
    if (method == "library.clearPlayQueue") {
        query("DELETE FROM queue");
        return nullptr;
    }
    throw Error("UNSUPPORTED", "Unknown local library operation");
}
} // namespace cerise
