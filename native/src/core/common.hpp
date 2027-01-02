#pragma once
#include <algorithm>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <nlohmann/json.hpp>
#include <optional>
#include <stdexcept>
#include <string>

namespace cerise {
using Json = nlohmann::json;
namespace fs = std::filesystem;
using Emit = std::function<void(std::string_view, const Json&)>;
struct Error : std::runtime_error {
    std::string code;
    Error(std::string codeValue, const std::string& message)
        : std::runtime_error(message), code(std::move(codeValue)) {}
};
inline fs::path path(const std::string& value) {
    return fs::path(std::u8string(value.begin(), value.end()));
}
inline std::string utf8(const fs::path& value) {
    const auto text = value.u8string();
    return {text.begin(), text.end()};
}
/// The clock's period and epoch differ between platforms, so ticks only compare on the same one.
inline std::int64_t ticks(fs::file_time_type time) {
    return static_cast<std::int64_t>(time.time_since_epoch().count());
}
inline void localFile(const fs::path& value) {
    if (!value.is_absolute() || !fs::is_regular_file(value))
        throw Error("NOT_FOUND", "Local audio file does not exist: " + utf8(value));
}
/// Online audio reaches FFmpeg only through the main process's loopback range proxy.
inline bool loopbackStream(std::string_view value) {
    constexpr std::string_view prefix = "http://127.0.0.1:";
    if (!value.starts_with(prefix))
        return false;
    const auto rest = value.substr(prefix.size());
    const auto slash = rest.find('/');
    if (slash == 0 || slash == std::string_view::npos || slash > 5 || slash + 1 == rest.size())
        return false;
    const auto digit = [](char c) { return c >= '0' && c <= '9'; };
    const auto token = [&](char c) {
        return digit(c) || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '-';
    };
    return std::ranges::all_of(rest.substr(0, slash), digit) &&
           std::ranges::all_of(rest.substr(slash + 1), token);
}
} // namespace cerise
