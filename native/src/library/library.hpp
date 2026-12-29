#pragma once
#include "core/common.hpp"
#include "library/media.hpp"
#include <atomic>
#include <memory>
#include <set>
#include <sqlite3.h>
#include <string>
namespace cerise {
struct DbCloser {
    void operator()(sqlite3* db) const noexcept { sqlite3_close(db); }
};
class Library {
    std::unique_ptr<sqlite3, DbCloser> db_;
    Media media_;
    Json interaction_ = Json::object();
    void importHomeActivity(std::int64_t since);
    Json dispatchImpl(std::string_view method, const Json& args, const std::atomic_bool& stopping);
    Emit emit_;
    Json query(std::string_view sql, std::initializer_list<Json> bindings = {});
    Json songs(std::string_view sql =
                   "SELECT id,path,data,status FROM songs WHERE status='active' ORDER BY id",
               std::initializer_list<Json> bindings = {});
    Json song(std::int64_t id);
    void save(const Json& song);
    Json transaction(const std::function<Json()>& operation);
    Json playlists(bool includeOnline = true);
    Json playlistSongs(std::int64_t id);
    std::size_t addPlaylistSongs(std::int64_t playlist, const Json& ids, bool addToLibrary,
                                 bool syncing = false);
    Json settings(std::string_view key, const Json& fallback);
    void setting(std::string_view key, const Json& value);
    Json scan(bool refresh, bool restore, const std::atomic_bool& stopping);
    Json upsert(Json item, std::optional<std::int64_t> folder);
    void clearLocalMemberships(Json& item);
    void forgetArtists(const std::set<std::string>& names);
    void validPlaylist(std::int64_t id, bool requireEditable = false);
    bool historyEnabled();
    void feedback(const std::string& mediaPath, std::string_view type,
                  const Json& contextRef = nullptr);
    Json history(std::string_view method, const Json& args);
    void setDisliked(const Json& song, bool disliked);

  public:
    Library(const fs::path& data, Emit emit);
    Json dispatch(std::string_view method, const Json& args, const std::atomic_bool& stopping);
    Media& media() { return media_; }
    /// Changes each time listening history is switched on or off, or cleared.
    static std::uint64_t historyRevision();
};
} // namespace cerise
