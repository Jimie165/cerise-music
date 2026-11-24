#pragma once
#include "core/common.hpp"
namespace cerise {
class Media {
    fs::path data_;

  public:
    explicit Media(fs::path data) : data_(std::move(data)) {}
    Json metadata(const fs::path& file, bool cover = true) const;
    fs::path coverCopy(const fs::path& source) const;
    fs::path videoCoverCopy(const fs::path& source) const;
    Json streamDetails(const std::string& url) const;
    std::string lyrics(const fs::path& file) const;
    static Json synchronizedLyrics(const fs::path& file);
    static bool audioFile(const fs::path& file);
    static std::string text(const fs::path& file);
};
} // namespace cerise
