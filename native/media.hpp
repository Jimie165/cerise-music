#pragma once
#include "common.hpp"
namespace cerise {
class Media {
    fs::path tools_;
    fs::path data_;

  public:
    Media(fs::path tools, fs::path data) : tools_(std::move(tools)), data_(std::move(data)) {}
    Json metadata(const fs::path& file, bool cover = true) const;
    fs::path coverCopy(const fs::path& source) const;
    Json streamDetails(const std::string& url) const;
    std::string lyrics(const fs::path& file) const;
    static Json synchronizedLyrics(const fs::path& file);
    static bool audioFile(const fs::path& file);
    static std::string text(const fs::path& file);
    const fs::path& tools() const { return tools_; }
};
} // namespace cerise
