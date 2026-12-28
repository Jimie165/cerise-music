#include "library/media.hpp"
#define WIN32_LEAN_AND_MEAN
#include "core/ffmpeg.hpp"
#include "library/artwork.hpp"
extern "C" {
#include <libavcodec/avcodec.h>
}
#include <algorithm>
#include <array>
#include <cctype>
#include <format>
#include <fstream>
#include <print>
#include <ranges>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <windows.h>

namespace cerise {
namespace {
std::string lower(std::string value) {
    std::ranges::transform(value, value.begin(),
                           [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return value;
}
// libavformat joins repeated tag fields with ';'. Some taggers append a field again on every save,
// so a file can hold the same ARTIST or GENRE dozens of times; keep each distinct value once.
std::string distinctValues(const std::string& value) {
    std::string result;
    std::vector<std::string> seen;
    for (const auto part : std::views::split(value, ';')) {
        const std::string item(part.begin(), part.end());
        auto key = lower(item);
        if (std::ranges::contains(seen, key))
            continue;
        seen.push_back(std::move(key));
        if (!result.empty())
            result += ';';
        result += item;
    }
    return result;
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
bool validUtf8(std::string_view text) {
    return text.empty() || MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(),
                                               static_cast<int>(text.size()), nullptr, 0) > 0;
}
std::string fromCodePage(std::string_view text, UINT codePage) {
    const auto size = static_cast<int>(text.size());
    std::wstring wide(MultiByteToWideChar(codePage, 0, text.data(), size, nullptr, 0), L'\0');
    MultiByteToWideChar(codePage, 0, text.data(), size, wide.data(), static_cast<int>(wide.size()));
    std::string result(WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()),
                                           nullptr, 0, nullptr, nullptr),
                       '\0');
    WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), result.data(),
                        static_cast<int>(result.size()), nullptr, nullptr);
    return result;
}
// 标签字节按原样保存。WAV 的 RIFF INFO 等标签没有编码声明，写入工具通常使用系统 ANSI
// 代码页，因此非 UTF-8 的字符串按该代码页解码，避免显示成替换字符或覆盖同名的 UTF-8 标签。
std::string legacyText(std::string_view text) {
    return validUtf8(text) ? std::string(text) : fromCodePage(text, CP_ACP);
}
struct Probe {
    Json tags = Json::object();
    double duration = 0, size = 0, bitrate = 0;
    int sampleRate = 0, channels = 0, bitDepth = 0;
    bool dolbyJoc = false;
    // Encoded bytes of the attached cover, empty when there is none.
    std::vector<std::uint8_t> picture;
};
Probe probe(const std::string& input) {
    const auto format = openMedia(input);
    const int index = av_find_best_stream(format.get(), AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
    if (index < 0)
        throw Error("DECODE", "Media has no audio stream");
    const auto* stream = format->streams[index];
    const auto* parameters = stream->codecpar;
    Probe result;
    // Stream tags override container tags of the same name.
    for (const auto* dictionary : {format->metadata, stream->metadata})
        for (const AVDictionaryEntry* entry = nullptr;
             (entry = av_dict_iterate(dictionary, entry)) != nullptr;)
            result.tags[lower(legacyText(entry->key))] = legacyText(entry->value);
    if (format->duration != AV_NOPTS_VALUE)
        result.duration = static_cast<double>(format->duration) / AV_TIME_BASE;
    if (format->pb)
        result.size = static_cast<double>(std::max<std::int64_t>(avio_size(format->pb), 0));
    result.bitrate = static_cast<double>(std::max<std::int64_t>(format->bit_rate, 0)) / 1000;
    result.sampleRate = parameters->sample_rate;
    result.channels = parameters->ch_layout.nb_channels;
    result.dolbyJoc = parameters->codec_id == AV_CODEC_ID_EAC3 &&
                      parameters->profile == AV_PROFILE_EAC3_DDP_ATMOS;
    result.bitDepth = parameters->bits_per_raw_sample > 0
                          ? parameters->bits_per_raw_sample
                          : av_get_bits_per_sample(parameters->codec_id);
    for (const auto* candidate : std::span(format->streams, format->nb_streams))
        if ((candidate->disposition & AV_DISPOSITION_ATTACHED_PIC) != 0) {
            const auto& packet = candidate->attached_pic;
            result.picture.assign(packet.data, packet.data + packet.size);
            break;
        }
    return result;
}
std::string hash(const std::ranges::input_range auto& bytes) {
    std::uint64_t value = 14695981039346656037ULL;
    for (const unsigned char c : bytes) {
        value ^= c;
        value *= 1099511628211ULL;
    }
    return std::format("{:016x}", value);
}
std::string key(const fs::path& file) {
    const auto input = utf8(file) + std::to_string(fs::file_size(file)) +
                       std::to_string(fs::last_write_time(file).time_since_epoch().count());
    return hash(input);
}
// Covers keep their original bytes, named by content so songs sharing a cover share one file.
// Every smaller size is a thumbnail generated from this file on demand.
fs::path storeArtwork(std::span<const std::uint8_t> image, const fs::path& directory) {
    const auto base = directory / hash(image);
    for (const auto* extension : {".jpg", ".png", ".gif", ".webp", ".bmp"})
        if (auto file = fs::path(base).replace_extension(extension); fs::is_regular_file(file))
            return file;
    fs::create_directories(directory);
    return writeArtwork(image, std::nullopt, fs::path(base).replace_extension(".jpg"));
}
} // namespace
bool Media::audioFile(const fs::path& file) {
    static constexpr auto extensions = std::to_array<std::string_view>(
        {".mp3", ".flac", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".aiff", ".aif", ".wma",
         ".ape", ".alac", ".ac3", ".ec3", ".eac3"});
    return std::ranges::contains(extensions, lower(utf8(file.extension())));
}
std::string Media::embeddedLyrics(const fs::path& file) {
    localFile(file);
    const auto tags = probe(utf8(file)).tags;
    for (const auto& name : {"lyrics", "unsyncedlyrics", "lyrics-eng"})
        if (tags.contains(name))
            return tags.at(name).get<std::string>();
    return {};
}
Json Media::metadata(const fs::path& file) const {
    localFile(file);
    const auto handle =
        CreateFileW(file.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (handle == INVALID_HANDLE_VALUE)
        throw Error("FILESYSTEM", "Cannot inspect file identity");
    BY_HANDLE_FILE_INFORMATION identity{};
    const bool identified = GetFileInformationByHandle(handle, &identity) != 0;
    CloseHandle(handle);
    if (!identified)
        throw Error("FILESYSTEM", "Cannot read file identity");
    const auto media = probe(utf8(file));
    const auto& tags = media.tags;
    Json result{{"path", utf8(file)},
                {"file_identity", std::format("{}:{}:{}:{}:{}", identity.dwVolumeSerialNumber,
                                              identity.nFileIndexHigh, identity.nFileIndexLow,
                                              identity.ftCreationTime.dwHighDateTime,
                                              identity.ftCreationTime.dwLowDateTime)},
                {"file_modified_ticks", fs::last_write_time(file).time_since_epoch().count()},
                {"release_date", tags.value("date", "")},
                {"language", tags.value("language", "")},
                {"isrc", tags.value("isrc", "")},
                {"recording_id", tags.value("musicbrainz_trackid", "")},
                {"title", tags.value("title", utf8(file.stem()))},
                {"artist", distinctValues(tags.value("artist", "Unknown Artist"))},
                {"album", tags.value("album", "Unknown Album")},
                {"duration", media.duration},
                {"size", fs::file_size(file)},
                {"sample_rate", media.sampleRate},
                {"channels", media.channels},
                {"dolby_joc", media.dolbyJoc},
                {"bitrate", media.bitrate},
                {"bit_depth", media.bitDepth},
                {"album_artist", distinctValues(tags.value("album_artist", ""))},
                {"genre", distinctValues(tags.value("genre", ""))},
                {"year", number(tags.value("date", Json{}))},
                {"play_count", 0},
                {"is_favorite", false},
                {"lyrics_offset_ms", 0},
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
    if (!media.picture.empty()) {
        try {
            const auto target = storeArtwork(media.picture, data_ / embeddedArtworkDirectory);
            result["cover_path"] = utf8(target);
            result["embedded_cover_path"] = utf8(target);
        } catch (const std::exception& error) {
            std::println(stderr, "Artwork extraction failed for {}: {}", utf8(file), error.what());
        }
    }
    return result;
}
Json Media::streamDetails(const std::string& url) const {
    if (!loopbackStream(url))
        throw Error("INVALID_INPUT", "Stream details require a loopback audio stream");
    const auto media = probe(url);
    return {{"duration", media.duration},      {"size", media.size},
            {"sample_rate", media.sampleRate}, {"channels", media.channels},
            {"bitrate", media.bitrate},        {"bit_depth", media.bitDepth},
            {"dolby_joc", media.dolbyJoc}};
}
static void artworkSource(const fs::path& source) {
    localFile(source);
    if (fs::file_size(source) > 64 * 1024 * 1024)
        throw Error("INVALID_INPUT", "Artwork file exceeds 64 MiB");
}
fs::path Media::videoCoverCopy(const fs::path& source) const {
    artworkSource(source);
    const auto target = data_ / "artwork" / (key(source) + ".mp4");
    if (fs::exists(target))
        return target;
    const auto format = openMedia(utf8(source));
    if (std::string_view(format->iformat->name).find("mp4") == std::string_view::npos ||
        std::ranges::none_of(std::span(format->streams, format->nb_streams),
                             [](const auto* stream) {
                                 return stream->codecpar->codec_type == AVMEDIA_TYPE_VIDEO &&
                                        !(stream->disposition & AV_DISPOSITION_ATTACHED_PIC);
                             }))
        throw Error("INVALID_INPUT", "Artwork requires an MP4 video stream");
    fs::create_directories(target.parent_path());
    const auto temporary =
        target.parent_path() /
        (utf8(target.stem()) + "-tmp-" + std::to_string(GetCurrentProcessId()) + ".mp4.part");
    try {
        fs::copy_file(source, temporary, fs::copy_options::overwrite_existing);
        fs::rename(temporary, target);
    } catch (...) {
        std::error_code error;
        fs::remove(temporary, error);
        throw;
    }
    return target;
}
fs::path Media::coverCopy(const fs::path& source) const {
    artworkSource(source);
    std::ifstream input(source, std::ios::binary);
    if (!input)
        throw Error("IO", "Cannot read artwork file");
    const std::vector<std::uint8_t> image((std::istreambuf_iterator<char>(input)), {});
    return storeArtwork(image, data_ / "artwork");
}
fs::path Media::coverThumbnail(const fs::path& source, unsigned size) const {
    if (size != 128 && size != 512 && size != 768)
        throw Error("INVALID_INPUT", "Unknown cover thumbnail size");
    const auto target =
        data_ / "cache/cover-thumbnails" / std::format("{}.thumb-{}.jpg", key(source), size);
    if (fs::is_regular_file(target))
        return target;
    std::ifstream input(source, std::ios::binary);
    if (!input)
        throw Error("IO", "Cannot read cached cover");
    const std::vector<std::uint8_t> image((std::istreambuf_iterator<char>(input)), {});
    fs::create_directories(target.parent_path());
    return writeArtwork(image, size, target);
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
