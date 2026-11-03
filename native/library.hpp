#pragma once
#include "common.hpp"
#include "media.hpp"
#include <atomic>
#include <memory>
#include <sqlite3.h>
namespace cerise {
struct DbCloser {
    void operator()(sqlite3* db) const noexcept { sqlite3_close(db); }
};
class Library {
    std::unique_ptr<sqlite3, DbCloser> db_;
    Media media_;
    Emit emit_;
    Json query(std::string_view sql, std::initializer_list<Json> bindings = {},
               sqlite3* source = nullptr);
    Json songs(std::string_view sql =
                   "SELECT id,path,data,status FROM songs WHERE status='active' ORDER BY id",
               std::initializer_list<Json> bindings = {});
    Json song(std::int64_t id);
    void save(const Json& song);
    Json transaction(const std::function<Json()>& operation);
    Json playlists();
    Json playlistSongs(std::int64_t id);
    Json settings(std::string_view key, const Json& fallback);
    void setting(std::string_view key, const Json& value);
    Json scan(bool refresh, bool restore, const std::atomic_bool& stopping);
    Json upsert(Json item, std::optional<std::int64_t> folder);
    void validPlaylist(std::int64_t id);

  public:
    Library(const fs::path& data, const fs::path& tools, Emit emit);
    Json dispatch(std::string_view method, const Json& args, const std::atomic_bool& stopping);
    Media& media() { return media_; }
};
} // namespace cerise
