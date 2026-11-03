#include "media.hpp"
#include "process.hpp"
#include <algorithm>
#include <atomic>
#include <cctype>
#include <format>
#include <fstream>
#include <print>

namespace cerise {
namespace {
void writeImage(const fs::path& tool, std::vector<std::string> args, const fs::path& target) {
    static std::atomic_uint64_t sequence{0};
    const auto temporary = target.parent_path() /
                           (utf8(target.stem()) + "-tmp-" + std::to_string(GetCurrentProcessId()) +
                            "-" + std::to_string(++sequence) + ".jpg");
    struct Cleanup {
        fs::path file;
        ~Cleanup() {
            std::error_code error;
            fs::remove(file, error);
        }
    };
    const Cleanup cleanup{temporary};
    args.push_back(utf8(temporary));
    capture(tool, args);
    if (!MoveFileExW(temporary.c_str(), target.c_str(), MOVEFILE_REPLACE_EXISTING))
        throw Error("IO", "Cannot publish cached artwork");
}
std::string lower(std::string value) {
    std::ranges::transform(value, value.begin(),
                           [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return value;
}
double number(const Json& value) {
    if (value.is_number())
        return value.get<double>();
    if (!value.is_string())
        return 0;
    try {
        return std::stod(value.get<std::string>());
    } catch (const std::exception&) {
        return 0;
    }
}
std::string key(const fs::path& file) {
    auto input = utf8(file) + std::to_string(fs::file_size(file)) +
                 std::to_string(fs::last_write_time(file).time_since_epoch().count());
    std::uint64_t hash = 14695981039346656037ULL;
    for (const unsigned char c : input) {
        hash ^= c;
        hash *= 1099511628211ULL;
    }
    return std::format("{:016x}", hash);
}
} // namespace
bool Media::audioFile(const fs::path& file) {
    const auto ext = lower(utf8(file.extension()));
    return ext == ".mp3" || ext == ".flac" || ext == ".wav" || ext == ".ogg" || ext == ".oga" ||
           ext == ".opus" || ext == ".m4a" || ext == ".aac" || ext == ".aiff" || ext == ".aif" ||
           ext == ".wma" || ext == ".ape" || ext == ".alac";
}
Json Media::metadata(const fs::path& file, bool cover) const {
    localFile(file);
    const auto raw = capture(tools_ / L"ffprobe.exe",
                             {"-v", "error", "-protocol_whitelist", "file,pipe", "-show_format",
                              "-show_streams", "-of", "json", "-i", utf8(file)});
    const auto probe = Json::parse(raw);
    const auto streams = probe.value("streams", Json::array());
    const auto stream = std::ranges::find_if(
        streams, [](const Json& item) { return item.value("codec_type", "") == "audio"; });
    if (stream == streams.end())
        throw Error("DECODE", "File has no audio stream");
    auto tags = Json::object();
    for (const auto& source : {probe.value("format", Json::object()).value("tags", Json::object()),
                               stream->value("tags", Json::object())}) {
        for (const auto& [name, value] : source.items())
            tags[lower(name)] = value;
    }
    const auto format = probe.value("format", Json::object());
    Json result{{"path", utf8(file)},
                {"title", tags.value("title", utf8(file.stem()))},
                {"artist", tags.value("artist", "Unknown Artist")},
                {"album", tags.value("album", "Unknown Album")},
                {"duration", number(format.value("duration", Json{}))},
                {"size", fs::file_size(file)},
                {"sample_rate", number(stream->value("sample_rate", Json{}))},
                {"channels", stream->value("channels", 0)},
                {"bitrate", number(format.value("bit_rate", Json{})) / 1000},
                {"bit_depth", number(stream->value("bits_per_raw_sample",
                                                   stream->value("bits_per_sample", Json{})))},
                {"album_artist", tags.value("album_artist", "")},
                {"genre", tags.value("genre", "")},
                {"year", number(tags.value("date", Json{}))},
                {"play_count", 0},
                {"is_favorite", false},
                {"lyrics_offset_ms", 0},
                {"lyrics_text", nullptr},
                {"cover_path", nullptr},
                {"embedded_cover_path", nullptr},
                {"artwork_path", nullptr},
                {"metadata_overridden", false}};
    for (const auto& [tag, field] : {std::pair{"track", "track"}, std::pair{"disc", "disc"}}) {
        const auto value = tags.value(tag, "");
        const auto slash = value.find('/');
        result[std::string(field) + "_number"] = number(value.substr(0, slash));
        result[std::string(field) + "_total"] =
            slash == std::string::npos ? 0 : number(value.substr(slash + 1));
    }
    for (const auto& name : {"lyrics", "unsyncedlyrics", "lyrics-eng"})
        if (tags.contains(name)) {
            result["embedded_lyrics"] = tags[name];
            break;
        }
    if (cover) {
        const auto image = std::ranges::find_if(streams, [](const Json& item) {
            return item.value("disposition", Json::object()).value("attached_pic", 0) == 1;
        });
        if (image != streams.end()) {
            const auto target = data_ / "cache/covers" / (key(file) + ".jpg");
            fs::create_directories(target.parent_path());
            if (!fs::exists(target)) {
                try {
                    writeImage(tools_ / L"ffmpeg.exe",
                               {"-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe", "-i",
                                utf8(file), "-map",
                                "0:" + std::to_string(image->at("index").get<int>()), "-frames:v",
                                "1", "-vf", "scale=1024:1024:force_original_aspect_ratio=decrease",
                                "-y"},
                               target);
                } catch (const std::exception& error) {
                    std::println(stderr, "Artwork extraction failed for {}: {}", utf8(file),
                                 error.what());
                }
            }
            if (fs::exists(target) && fs::file_size(target) > 0) {
                result["cover_path"] = utf8(target);
                result["embedded_cover_path"] = utf8(target);
            }
        }
    }
    return result;
}
fs::path Media::coverCopy(const fs::path& source) const {
    localFile(source);
    const auto target = data_ / "artwork" / (key(source) + ".jpg");
    fs::create_directories(target.parent_path());
    writeImage(tools_ / L"ffmpeg.exe",
               {"-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", utf8(source),
                "-frames:v", "1", "-vf", "scale=2048:2048:force_original_aspect_ratio=decrease",
                "-y"},
               target);
    return target;
}
std::string Media::text(const fs::path& file) {
    localFile(file);
    if (fs::file_size(file) > 8 * 1024 * 1024)
        throw Error("INVALID_INPUT", "Text file exceeds 8 MiB");
    std::ifstream input(file, std::ios::binary);
    if (!input)
        throw Error("IO", "Cannot read text file");
    std::string data((std::istreambuf_iterator<char>(input)), {});
    if (data.starts_with("\xef\xbb\xbf"))
        data.erase(0, 3);
    if (data.starts_with("\xff\xfe") || data.starts_with("\xfe\xff")) {
        const bool little = static_cast<unsigned char>(data[0]) == 0xff;
        std::wstring wide;
        for (std::size_t i = 2; i + 1 < data.size(); i += 2) {
            const auto a = static_cast<unsigned char>(data[i]),
                       b = static_cast<unsigned char>(data[i + 1]);
            wide += static_cast<wchar_t>(little ? a | (b << 8) : (a << 8) | b);
        }
        const auto length =
            WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide.data(),
                                static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
        if (length == 0 && !wide.empty())
            throw Error("INVALID_INPUT", "Invalid UTF-16 lyrics");
        data.resize(static_cast<std::size_t>(length));
        WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide.data(),
                            static_cast<int>(wide.size()), data.data(), length, nullptr, nullptr);
    }
    return data;
}
std::string Media::lyrics(const fs::path& file) const {
    localFile(file);
    if (!audioFile(file))
        throw Error("INVALID_INPUT", "Lyrics require a local audio path");
    for (const auto& ext : {".ttml", ".lrc", ".txt"}) {
        auto sidecar = file;
        sidecar.replace_extension(ext);
        if (fs::is_regular_file(sidecar))
            return text(sidecar);
    }
    return "";
}
} // namespace cerise
