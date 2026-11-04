#include "library.hpp"
#include <algorithm>
#include <chrono>
#include <format>
#include <fstream>
#include <print>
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
std::string normal(const fs::path& value) {
    auto result = utf8(fs::weakly_canonical(value));
    std::ranges::transform(result, result.begin(),
                           [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return result;
}
} // namespace
Library::Library(const fs::path& data, const fs::path& tools, Emit emit)
    : media_(tools, data), emit_(std::move(emit)) {
    fs::create_directories(data);
    sqlite3* connection = nullptr;
    const auto code = sqlite3_open_v2(utf8(data / "library.sqlite3").c_str(), &connection,
                                      SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nullptr);
    db_.reset(connection);
    if (code != SQLITE_OK)
        throw Error("DATABASE", connection ? sqlite3_errmsg(connection) : "Cannot open library");
    sqlite3_busy_timeout(db_.get(), 5000);
    query("PRAGMA foreign_keys=ON");
    query("PRAGMA journal_mode=WAL");
    query("BEGIN IMMEDIATE");
    query("CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL)");
    const auto version = query("SELECT version FROM schema_version");
    if (!version.empty() && version[0]["version"] != 1)
        throw Error("DATABASE", "Unsupported Cerise library version");
    if (version.empty())
        query("INSERT INTO schema_version VALUES(1)");
    query("CREATE TABLE IF NOT EXISTS songs(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT NOT "
          "NULL COLLATE "
          "NOCASE UNIQUE,data TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active')");
    query("CREATE TABLE IF NOT EXISTS folders(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT NOT "
          "NULL COLLATE "
          "NOCASE UNIQUE,created_at TEXT NOT NULL)");
    query("CREATE TABLE IF NOT EXISTS song_folders(song_id INTEGER NOT NULL REFERENCES songs(id) "
          "ON DELETE CASCADE,folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE "
          "CASCADE,PRIMARY KEY(song_id,folder_id))");
    query("CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT "
          "NULL,description TEXT,cover_path TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT "
          "NULL,last_played_at TEXT)");
    query("CREATE TABLE IF NOT EXISTS playlist_items(id INTEGER PRIMARY KEY "
          "AUTOINCREMENT,playlist_id INTEGER "
          "NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,song_id INTEGER NOT NULL REFERENCES "
          "songs(id) ON DELETE CASCADE,position INTEGER NOT NULL)");
    query("CREATE INDEX IF NOT EXISTS playlist_order ON playlist_items(playlist_id,position)");
    query("CREATE TABLE IF NOT EXISTS queue(id INTEGER PRIMARY KEY AUTOINCREMENT,song_id INTEGER "
          "NOT NULL "
          "REFERENCES songs(id) ON DELETE CASCADE,position INTEGER NOT NULL)");
    query("CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)");
    query("CREATE TABLE IF NOT EXISTS online_lyrics(path TEXT PRIMARY KEY,lyrics_text "
          "TEXT,offset_ms INTEGER NOT NULL)");
    query("COMMIT");
}
Json Library::query(std::string_view sql, std::initializer_list<Json> bindings, sqlite3* source) {
    auto* connection = source ? source : db_.get();
    sqlite3_stmt* raw = nullptr;
    if (sqlite3_prepare_v2(connection, sql.data(), static_cast<int>(sql.size()), &raw, nullptr) !=
        SQLITE_OK)
        throw Error("DATABASE", sqlite3_errmsg(connection));
    const std::unique_ptr<sqlite3_stmt, StatementCloser> statement(raw);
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
        value["id"] = row.at("id");
        value["path"] = row.at("path").get<std::string>().starts_with("online://")
                            ? row.at("path")
                            : Json(utf8(fs::weakly_canonical(path(row.at("path")))));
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
    const auto rows =
        songs("SELECT id,path,data,status FROM songs WHERE path=?", {item.at("path")});
    if (!rows.empty()) {
        const auto& old = rows[0];
        for (const auto& key :
             {"play_count", "last_played_at", "is_favorite", "rating", "lyrics_text",
              "lyrics_source_path", "lyrics_offset_ms", "artwork_path", "metadata_overridden"})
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
                emit_("library_scan_progress",
                      {{"scanned", scanned}, {"failed", failed}, {"path", utf8(canonical)}});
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
    return songs("SELECT id,path,data,status FROM songs WHERE status='active' AND path NOT LIKE "
                 "'online://%' ORDER BY id");
}
void Library::validPlaylist(std::int64_t id) {
    if (query("SELECT id FROM playlists WHERE id=?", {id}).empty())
        throw Error("NOT_FOUND", "Playlist does not exist");
}
Json Library::playlists() {
    return query(
        "SELECT p.*, (SELECT count(*) FROM playlist_items i JOIN songs s ON s.id=i.song_id WHERE "
        "i.playlist_id=p.id AND s.status='active') AS song_count FROM playlists p ORDER BY p.id");
}
Json Library::playlistSongs(std::int64_t id) {
    validPlaylist(id);
    return songs(
        "SELECT s.id,s.path,s.data,s.status,i.id AS unique_id FROM playlist_items i JOIN songs s "
        "ON s.id=i.song_id WHERE i.playlist_id=? AND s.status='active' ORDER BY i.position,i.id",
        {id});
}
Json Library::dispatch(std::string_view method, const Json& a, const std::atomic_bool& stopping) {
    const auto id = [&] { return a.at("id").get<std::int64_t>(); };
    if (method == "library.importLegacy") {
        const auto file = path(a.at("path"));
        localFile(file);
        if (!query("SELECT id FROM songs LIMIT 1").empty() ||
            !query("SELECT id FROM playlists LIMIT 1").empty() ||
            !query("SELECT id FROM folders LIMIT 1").empty())
            throw Error("INVALID_INPUT", "Import requires an empty Cerise library");
        sqlite3* raw = nullptr;
        const auto result =
            sqlite3_open_v2(utf8(file).c_str(), &raw, SQLITE_OPEN_READONLY, nullptr);
        const std::unique_ptr<sqlite3, DbCloser> legacy(raw);
        if (result != SQLITE_OK)
            throw Error("DATABASE", "Cannot open legacy database copy read-only");
        const auto version =
            query("SELECT version FROM schema_version ORDER BY id DESC LIMIT 1", {}, raw);
        if (version.empty() || version[0]["version"] != 18)
            throw Error("DATABASE", "Only Simple Player schema 18 database copies are supported");
        return transaction([&] {
            std::set<std::int64_t> folderIds;
            for (const auto& folder : query("SELECT * FROM library_folders", {}, raw)) {
                if (folder.value("folder_type", "music") != "music" &&
                    folder.value("folder_type", "music") != "mixed")
                    continue;
                query("INSERT INTO folders(id,path,created_at) VALUES(?,?,?)",
                      {folder.at("id"), utf8(fs::weakly_canonical(path(folder.at("path")))),
                       folder.at("created_at")});
                folderIds.insert(folder.at("id").get<std::int64_t>());
            }
            std::size_t count = 0;
            for (auto item : query("SELECT * FROM songs", {}, raw)) {
                if (!Media::audioFile(path(item.at("path"))))
                    continue;
                item["path"] = utf8(fs::weakly_canonical(path(item.at("path"))));
                item["is_favorite"] = item.value("is_favorite", 0) != 0;
                item["metadata_overridden"] = item.value("metadata_overridden", Json{}).is_number()
                                                  ? item["metadata_overridden"].get<int>() != 0
                                                  : false;
                item["embedded_cover_path"] = item.value("cover_path", Json{});
                for (const auto& key : {"embedded_cover_path", "artwork_path"})
                    if (item.value(key, Json{}).is_string()) {
                        const auto original = path(item[key]);
                        const auto candidate =
                            original.is_absolute() ? original : file.parent_path() / original;
                        if (fs::is_regular_file(candidate))
                            item[key] = utf8(media_.coverCopy(candidate));
                        else
                            item[key] = nullptr;
                    }
                item["cover_path"] = item.value("artwork_path", Json{}).is_null()
                                         ? item["embedded_cover_path"]
                                         : item["artwork_path"];
                query(
                    "INSERT INTO songs(id,path,data,status) VALUES(?,?,?,?)",
                    {item.at("id"), item.at("path"), item.dump(), item.value("status", "active")});
                if (item.value("folder_id", Json{}).is_number_integer() &&
                    folderIds.contains(item["folder_id"].get<std::int64_t>()))
                    query("INSERT INTO song_folders VALUES(?,?)",
                          {item.at("id"), item["folder_id"]});
                ++count;
            }
            for (auto playlist : query("SELECT * FROM playlists", {}, raw)) {
                if (playlist.value("cover_path", Json{}).is_string()) {
                    const auto original = path(playlist["cover_path"]);
                    const auto candidate =
                        original.is_absolute() ? original : file.parent_path() / original;
                    playlist["cover_path"] = fs::is_regular_file(candidate)
                                                 ? Json(utf8(media_.coverCopy(candidate)))
                                                 : Json{};
                }
                query("INSERT INTO "
                      "playlists(id,name,description,cover_path,created_at,updated_at,last_played_"
                      "at) VALUES(?,?,?,?,?,?,?)",
                      {playlist.at("id"), playlist.at("name"),
                       playlist.value("description", Json{}), playlist.value("cover_path", Json{}),
                       playlist.at("created_at"), playlist.at("updated_at"),
                       playlist.value("last_played_at", Json{})});
            }
            for (const auto& item :
                 query("SELECT * FROM playlist_songs ORDER BY position,id", {}, raw))
                if (!query("SELECT id FROM songs WHERE id=?", {item.at("song_id")}).empty())
                    query("INSERT INTO playlist_items(id,playlist_id,song_id,position) "
                          "VALUES(?,?,?,?)",
                          {item.at("id"), item.at("playlist_id"), item.at("song_id"),
                           item.at("position")});
            for (const auto& item : query("SELECT * FROM play_queue ORDER BY position", {}, raw))
                if (!query("SELECT id FROM songs WHERE id=?", {item.at("song_id")}).empty())
                    query("INSERT INTO queue(song_id,position) VALUES(?,?)",
                          {item.at("song_id"), item.at("position")});
            if (!query("SELECT name FROM sqlite_master WHERE type='table' AND name='app_settings'",
                       {}, raw)
                     .empty()) {
                auto ignored = Json{{"common", Json::array()}, {"music", Json::array()}};
                for (const auto& key : {"library.ignored_dirs", "library.ignored_dirs.common",
                                        "library.ignored_dirs.music"}) {
                    const auto rows =
                        query("SELECT value FROM app_settings WHERE key=?", {key}, raw);
                    if (!rows.empty()) {
                        const auto names = Json::parse(rows[0].at("value").get<std::string>());
                        if (!names.is_array() || std::ranges::any_of(names, [](const Json& name) {
                                return !name.is_string();
                            }))
                            throw Error("DATABASE", "Invalid imported ignore rules");
                        ignored[std::string_view(key).ends_with("music") ? "music" : "common"] =
                            names;
                    }
                }
                setting("ignored", ignored);
            }
            emit_("library_scan_complete", {{"scanned", count}, {"failed", 0}});
            return Json{
                {"songs", count}, {"playlists", playlists().size()}, {"folders", folderIds.size()}};
        });
    }
    if (method == "file.metadata" || method == "file.originalMetadata") {
        const auto file = fs::weakly_canonical(path(a.at("path")));
        if (method == "file.originalMetadata")
            return media_.metadata(file);
        auto existing = songs("SELECT id,path,data,status FROM songs WHERE path=?", {utf8(file)});
        return existing.empty() ? media_.metadata(file) : existing[0];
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
        const auto embedded = media_.metadata(file, false).value("embedded_lyrics", Json{});
        if (embedded.is_string() && !embedded.get<std::string>().empty())
            return false;
        return transaction([&] {
            auto current = song(a.at("id"));
            if (fs::weakly_canonical(path(current.at("path"))) != file ||
                current.value("status", "") != "active")
                return Json(false);
            for (const auto* key : {"lyrics_text", "lyrics_source_path"}) {
                const auto value = current.value(key, Json{});
                if (value.is_string() &&
                    value.get<std::string>().find_first_not_of(" \r\n\t") != std::string::npos)
                    return Json(false);
            }
            current["lyrics_text"] = text;
            save(current);
            return Json(true);
        });
    }
    if (method == "audio.lyrics") {
        const auto file = path(a.at("path"));
        const auto existing =
            songs("SELECT id,path,data,status FROM songs WHERE path=?", {utf8(file)});
        if (!existing.empty() && existing[0].value("lyrics_text", Json{}).is_string())
            return Json{{"text", existing[0]["lyrics_text"]},
                        {"offset_ms", existing[0].value("lyrics_offset_ms", 0)}};
        auto text = media_.lyrics(file);
        auto timed = Json::array();
        if (text.empty())
            timed = Media::synchronizedLyrics(file);
        if (text.empty() && timed.empty()) {
            const auto embedded = media_.metadata(file, false).value("embedded_lyrics", Json{});
            if (embedded.is_string())
                text = embedded.get<std::string>();
        }
        return Json{{"text", text},
                    {"timed_lines", timed},
                    {"offset_ms", existing.empty() ? 0 : existing[0].value("lyrics_offset_ms", 0)}};
    }
    if (method == "library.registerOnline") {
        auto item = a.at("song");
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
            if (!old.empty())
                return old[0];
            item.erase("id");
            item["path"] = identity;
            item["is_favorite"] = false;
            item["play_count"] = 0;
            query("INSERT INTO songs(path,data,status) VALUES(?,?,'active')",
                  {identity, item.dump()});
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
        return songs(
            "SELECT id,path,data,status FROM songs WHERE status='active' AND path NOT LIKE "
            "'online://%' ORDER BY id");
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
        for (const auto& item :
             songs("SELECT id,path,data,status FROM songs WHERE status='excluded'")) {
            auto relative = path(item["path"]).lexically_relative(folder);
            if (!relative.empty() && *relative.begin() != "..")
                excluded.push_back(item);
        }
        return Json{
            {"songs", all}, {"existing_folder", !old.empty()}, {"excluded_songs", excluded}};
    }
    if (method == "library.removeFolder")
        return transaction([&] {
            const auto target = normal(path(a.at("folder")));
            for (const auto& folder : query("SELECT id,path FROM folders"))
                if (normal(path(folder.at("path"))) == target)
                    query("DELETE FROM folders WHERE id=?", {folder.at("id")});
            query("DELETE FROM songs WHERE NOT EXISTS(SELECT 1 FROM song_folders f WHERE "
                  "f.song_id=songs.id) AND path NOT LIKE 'online://%'");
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
        auto term = a.at("query").get<std::string>();
        std::string pattern = "%";
        for (const char c : term) {
            if (c == '%' || c == '_' || c == '\\')
                pattern += '\\';
            pattern += c;
        }
        pattern += '%';
        return songs(
            "SELECT id,path,data,status FROM songs WHERE status='active' AND path NOT LIKE "
            "'online://%' AND "
            "(json_extract(data,'$.title') LIKE ? ESCAPE '\\' OR json_extract(data,'$.artist') "
            "LIKE ? ESCAPE '\\' OR json_extract(data,'$.album') LIKE ? ESCAPE '\\') ORDER BY id",
            {pattern, pattern, pattern});
    }
    if (method == "library.deleteSong" || method == "library.batchDeleteSongs")
        return transaction([&] {
            const auto ids = method == "library.deleteSong" ? Json::array({id()}) : a.at("ids");
            for (const auto& songId : ids) {
                song(songId);
                query("UPDATE songs SET status='excluded' WHERE id=?", {songId});
            }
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
    if (method == "library.toggleFavorite" || method == "library.batchToggleFavorite" ||
        method == "library.incrementPlayCount")
        return transaction([&] {
            const auto ids =
                method == "library.batchToggleFavorite" ? a.at("ids") : Json::array({id()});
            bool favorite = false;
            for (const auto& songId : ids) {
                auto item = song(songId);
                if (method == "library.incrementPlayCount") {
                    item["play_count"] = item.value("play_count", 0) + 1;
                    item["last_played_at"] = now();
                } else {
                    favorite = method == "library.toggleFavorite"
                                   ? !item.value("is_favorite", false)
                                   : a.at("isFavorite").get<bool>();
                    item["is_favorite"] = favorite;
                }
                save(item);
            }
            return method == "library.toggleFavorite" ? Json(favorite) : Json{};
        });
    if (method == "library.getFavorites") {
        auto list = songs("SELECT id,path,data,status FROM songs WHERE status='active' AND "
                          "json_extract(data,'$.is_favorite')=1 ORDER BY id");
        if (a.value("sortOrder", "asc") == "desc")
            std::reverse(list.begin(), list.end());
        return list;
    }
    if (method == "library.updateSongDetails") {
        const auto request = a.at("request");
        const auto artwork =
            request.value("artwork_source_path", Json{}).is_string()
                ? Json(utf8(media_.coverCopy(path(request["artwork_source_path"]))))
                : Json{};
        return transaction([&] {
            auto item = song(request.at("id"));
            for (const auto& key : {"title", "artist", "album"})
                if (!request.at(key).is_string() || request.at(key).get<std::string>().empty())
                    throw Error("INVALID_INPUT", "Title, artist and album cannot be empty");
            for (const auto& [key, value] : request.items())
                if (key != "id" && key != "artwork_source_path" && key != "remove_artwork")
                    item[key] = value;
            if (request.value("remove_artwork", false)) {
                item["artwork_path"] = nullptr;
                item["cover_path"] = item.value("embedded_cover_path", Json{});
            }
            if (!artwork.is_null()) {
                item["artwork_path"] = artwork;
                item["cover_path"] = item["artwork_path"];
            }
            save(item);
            return item;
        });
    }
    if (method == "library.updateAlbumDetails")
        return transaction([&] {
            const auto request = a.at("request");
            auto artwork = Json{};
            if (request.value("artwork_source_path", Json{}).is_string())
                artwork = utf8(media_.coverCopy(path(request["artwork_source_path"])));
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
                if (request.value("remove_artwork", false)) {
                    item["artwork_path"] = nullptr;
                    item["cover_path"] = item.value("embedded_cover_path", Json{});
                }
                if (!artwork.is_null()) {
                    item["artwork_path"] = artwork;
                    item["cover_path"] = artwork;
                }
                save(item);
                result.push_back(item);
            }
            return result;
        });
    if (method == "library.getPlaylists")
        return playlists();
    if (method == "library.createPlaylist") {
        const auto name = a.at("name").get<std::string>();
        if (name.empty())
            throw Error("INVALID_INPUT", "Playlist name cannot be empty");
        query("INSERT INTO playlists(name,created_at,updated_at) VALUES(?,?,?)",
              {name, now(), now()});
        const auto created = sqlite3_last_insert_rowid(db_.get());
        for (const auto& item : playlists())
            if (item["id"] == created)
                return item;
    }
    if (method == "library.deletePlaylist") {
        validPlaylist(id());
        query("DELETE FROM playlists WHERE id=?", {id()});
        return nullptr;
    }
    if (method == "library.renamePlaylist" || method == "library.updatePlaylistInfo") {
        validPlaylist(id());
        if (a.at("name").get<std::string>().empty())
            throw Error("INVALID_INPUT", "Playlist name cannot be empty");
        query("UPDATE playlists SET name=?,description=coalesce(?,description),updated_at=? WHERE "
              "id=?",
              {a.at("name"), a.value("description", Json{}), now(), id()});
        return nullptr;
    }
    if (method == "library.updatePlaylistCover") {
        validPlaylist(id());
        const auto cover = media_.coverCopy(path(a.at("coverPath")));
        query("UPDATE playlists SET cover_path=?,updated_at=? WHERE id=?",
              {utf8(cover), now(), id()});
        return nullptr;
    }
    if (method == "library.markPlaylistAsPlayed") {
        validPlaylist(id());
        query("UPDATE playlists SET last_played_at=? WHERE id=?", {now(), id()});
        return nullptr;
    }
    if (method == "library.getPlaylistSongs")
        return playlistSongs(id());
    if (method == "library.getPlaylistCoverPaths") {
        auto result = Json::array();
        std::set<std::string> seen;
        for (const auto& item : playlistSongs(id()))
            if (item.value("cover_path", Json{}).is_string() &&
                seen.insert(item["cover_path"]).second) {
                result.push_back(item["cover_path"]);
                if (result.size() == 4)
                    break;
            }
        return result;
    }
    if (method == "library.addToPlaylist" || method == "library.batchAddToPlaylist")
        return transaction([&] {
            const auto playlist = a.at("playlistId").get<std::int64_t>();
            validPlaylist(playlist);
            const auto ids =
                method == "library.addToPlaylist" ? Json::array({a.at("songId")}) : a.at("songIds");
            for (const auto& songId : ids) {
                song(songId);
                query("INSERT INTO playlist_items(playlist_id,song_id,position) SELECT "
                      "?,?,coalesce(max(position)+1,0) FROM playlist_items WHERE playlist_id=?",
                      {playlist, songId, playlist});
            }
            return Json{};
        });
    if (method == "library.removeFromPlaylist" || method == "library.batchRemoveFromPlaylist" ||
        method == "library.batchRemovePlaylistItems")
        return transaction([&] {
            const auto playlist = a.at("playlistId").get<std::int64_t>();
            validPlaylist(playlist);
            if (method == "library.batchRemovePlaylistItems")
                for (const auto& item : a.at("uniqueIds"))
                    query("DELETE FROM playlist_items WHERE playlist_id=? AND id=?",
                          {playlist, item});
            else {
                const auto ids = method == "library.removeFromPlaylist"
                                     ? Json::array({a.at("songId")})
                                     : a.at("songIds");
                for (const auto& songId : ids)
                    query("DELETE FROM playlist_items WHERE playlist_id=? AND song_id=?",
                          {playlist, songId});
            }
            return Json{};
        });
    if (method == "library.reorderPlaylistSongs")
        return transaction([&] {
            const auto playlist = a.at("playlistId").get<std::int64_t>();
            validPlaylist(playlist);
            const auto current =
                query("SELECT id FROM playlist_items WHERE playlist_id=? ORDER BY position,id",
                      {playlist});
            const auto ids = a.at("songIds");
            std::set<std::int64_t> expected, received;
            for (const auto& item : current)
                expected.insert(item.at("id").get<std::int64_t>());
            for (const auto& item : ids)
                received.insert(item.get<std::int64_t>());
            if (ids.size() != current.size() || expected != received)
                throw Error("INVALID_INPUT", "Playlist item IDs changed; reload before reordering");
            for (std::size_t i = 0; i < ids.size(); ++i)
                query("UPDATE playlist_items SET position=? WHERE playlist_id=? AND id=?",
                      {i, playlist, ids[i]});
            return Json{};
        });
    if (method == "library.savePlayQueue")
        return transaction([&] {
            for (const auto& songId : a.at("songIds"))
                song(songId);
            query("DELETE FROM queue");
            std::size_t index = 0;
            for (const auto& songId : a.at("songIds"))
                query("INSERT INTO queue(song_id,position) VALUES(?,?)", {songId, index++});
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
