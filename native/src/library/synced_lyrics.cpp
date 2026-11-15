#include "library/media.hpp"
#include <array>
#include <fstream>
#include <span>
#include <vector>
#include <windows.h>
namespace cerise {
namespace {
using Bytes = std::span<const unsigned char>;
std::uint32_t integer(Bytes bytes, bool sync = false) {
    std::uint32_t value = 0;
    for (const auto byte : bytes)
        value = (value << (sync ? 7 : 8)) | (sync ? byte & 0x7f : byte);
    return value;
}
std::vector<unsigned char> unsync(Bytes input) {
    std::vector<unsigned char> result;
    result.reserve(input.size());
    for (std::size_t i = 0; i < input.size(); ++i) {
        result.push_back(input[i]);
        if (input[i] == 0xff && i + 1 < input.size() && input[i + 1] == 0)
            ++i;
    }
    return result;
}
std::string text(Bytes bytes, unsigned char encoding, bool& little) {
    std::wstring wide;
    if (encoding == 1 || encoding == 2) {
        if (bytes.size() % 2 != 0)
            throw Error("INVALID_INPUT", "Invalid UTF-16 SYLT text");
        if (bytes.size() >= 2 &&
            ((bytes[0] == 0xff && bytes[1] == 0xfe) || (bytes[0] == 0xfe && bytes[1] == 0xff))) {
            little = bytes[0] == 0xff;
            bytes = bytes.subspan(2);
        } else if (encoding == 2)
            little = false;
        for (std::size_t i = 0; i + 1 < bytes.size(); i += 2)
            wide += static_cast<wchar_t>(little ? bytes[i] | bytes[i + 1] << 8
                                                : bytes[i] << 8 | bytes[i + 1]);
    } else {
        const auto codepage = encoding == 3 ? CP_UTF8 : 28591U;
        const auto* source = static_cast<const char*>(static_cast<const void*>(bytes.data()));
        const auto size = static_cast<int>(bytes.size());
        const auto count = MultiByteToWideChar(codepage, 0, source, size, nullptr, 0);
        if (count == 0 && !bytes.empty())
            throw Error("INVALID_INPUT", "Invalid SYLT text");
        wide.resize(static_cast<std::size_t>(count));
        MultiByteToWideChar(codepage, 0, source, size, wide.data(), count);
    }
    const auto count =
        WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide.data(),
                            static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
    if (count == 0 && !wide.empty())
        throw Error("INVALID_INPUT", "Invalid SYLT Unicode");
    std::string result(static_cast<std::size_t>(count), '\0');
    WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wide.data(), static_cast<int>(wide.size()),
                        result.data(), count, nullptr, nullptr);
    return result;
}
std::string terminated(Bytes frame, std::size_t& offset, unsigned char encoding, bool& little) {
    const auto start = offset;
    const std::size_t step = (encoding == 1 || encoding == 2) ? 2 : 1;
    while (offset + step <= frame.size()) {
        if (frame[offset] == 0 && (step == 1 || frame[offset + 1] == 0)) {
            const auto value = text(frame.subspan(start, offset - start), encoding, little);
            offset += step;
            return value;
        }
        offset += step;
    }
    throw Error("INVALID_INPUT", "Unterminated SYLT text");
}
Json frameLyrics(Bytes frame) {
    if (frame.size() < 6 || frame[0] > 3 || (frame[4] != 1 && frame[4] != 2))
        throw Error("INVALID_INPUT", "Invalid SYLT frame");
    bool little = true;
    std::size_t offset = 6;
    terminated(frame, offset, frame[0], little);
    auto lines = Json::array();
    while (offset < frame.size()) {
        auto value = terminated(frame, offset, frame[0], little);
        if (frame.size() - offset < 4)
            throw Error("INVALID_INPUT", "Truncated SYLT timestamp");
        const auto stamp = integer(frame.subspan(offset, 4));
        offset += 4;
        if (!value.empty())
            lines.push_back({{"text", value},
                             {"time_ms", frame[4] == 2 ? Json(stamp) : Json{}},
                             {"translation", nullptr}});
    }
    return lines;
}
} // namespace
Json Media::synchronizedLyrics(const fs::path& file) {
    std::ifstream input(file, std::ios::binary);
    if (!input)
        throw Error("IO", "Cannot read synchronized lyrics");
    std::array<unsigned char, 10> header{};
    input.read(static_cast<char*>(static_cast<void*>(header.data())), header.size());
    if (input.gcount() != static_cast<std::streamsize>(header.size()) || header[0] != 'I' ||
        header[1] != 'D' || header[2] != '3' || header[3] < 2 || header[3] > 4)
        return Json::array();
    const auto version = header[3];
    const auto size = integer(Bytes(header).subspan(6, 4), true);
    if (size > 32 * 1024 * 1024)
        throw Error("INVALID_INPUT", "ID3 tag exceeds 32 MiB");
    std::vector<unsigned char> data(size);
    input.read(static_cast<char*>(static_cast<void*>(data.data())), size);
    if (input.gcount() != size)
        throw Error("INVALID_INPUT", "Truncated ID3 tag");
    if (version < 4 && (header[5] & 0x80) != 0)
        data = unsync(data);
    std::size_t offset = 0;
    if ((header[5] & 0x40) != 0) {
        if (version == 2)
            return Json::array();
        if (data.size() < 4)
            throw Error("INVALID_INPUT", "Invalid ID3 extended header");
        offset = integer(Bytes(data).first(4), version == 4) + (version == 3 ? 4U : 0U);
    }
    auto fallback = Json::array();
    const std::size_t width = version == 2 ? 6 : 10;
    while (offset + width <= data.size() && data[offset] != 0) {
        const auto frame = Bytes(data).subspan(offset);
        const auto length =
            integer(frame.subspan(version == 2 ? 3 : 4, version == 2 ? 3 : 4), version == 4);
        if (length > frame.size() - width)
            throw Error("INVALID_INPUT", "Truncated ID3 frame");
        const bool sylt = version == 2 ? (frame[0] == 'S' && frame[1] == 'L' && frame[2] == 'T')
                                       : (frame[0] == 'S' && frame[1] == 'Y' && frame[2] == 'L' &&
                                          frame[3] == 'T');
        if (sylt) {
            auto payload = frame.subspan(width, length);
            std::vector<unsigned char> decoded;
            const auto flags = version == 2 ? 0 : frame[9];
            if ((version == 3 && (flags & 0xe0) != 0) || (version == 4 && (flags & 0x4d) != 0))
                throw Error("INVALID_INPUT",
                            "Compressed, encrypted or grouped SYLT is unsupported");
            if (version == 4 && ((flags & 2) != 0 || (header[5] & 0x80) != 0)) {
                decoded = unsync(payload);
                payload = decoded;
            }
            auto lines = frameLyrics(payload);
            if (payload[5] == 1 || payload[5] == 2)
                return lines;
            if (fallback.empty())
                fallback = std::move(lines);
        }
        offset += width + length;
    }
    return fallback;
}
} // namespace cerise
