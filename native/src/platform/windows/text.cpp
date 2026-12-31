#include "platform/text.hpp"
#include <windows.h>

namespace cerise {
namespace {
std::wstring decode(std::string_view text, UINT codePage) {
    const auto size = static_cast<int>(text.size());
    std::wstring wide(MultiByteToWideChar(codePage, 0, text.data(), size, nullptr, 0), L'\0');
    MultiByteToWideChar(codePage, 0, text.data(), size, wide.data(), static_cast<int>(wide.size()));
    return wide;
}
std::string encode(std::wstring_view wide, DWORD flags) {
    const auto size = static_cast<int>(wide.size());
    std::string text(
        WideCharToMultiByte(CP_UTF8, flags, wide.data(), size, nullptr, 0, nullptr, nullptr), '\0');
    WideCharToMultiByte(CP_UTF8, flags, wide.data(), size, text.data(),
                        static_cast<int>(text.size()), nullptr, nullptr);
    return text;
}
} // namespace
std::u16string toUtf16(std::string_view text) {
    const auto wide = decode(text, CP_UTF8);
    return {wide.begin(), wide.end()};
}
std::optional<std::string> toUtf8(std::u16string_view text) {
    auto result = encode(std::wstring(text.begin(), text.end()), WC_ERR_INVALID_CHARS);
    if (result.empty() && !text.empty())
        return std::nullopt;
    return result;
}
std::u16string lowercase(std::u16string_view text) {
    if (text.empty())
        return {};
    const std::wstring wide(text.begin(), text.end());
    const auto size = static_cast<int>(wide.size());
    std::wstring lower(wide.size(), L'\0');
    LCMapStringEx(LOCALE_NAME_INVARIANT, LCMAP_LOWERCASE, wide.data(), size, lower.data(), size,
                  nullptr, nullptr, 0);
    return {lower.begin(), lower.end()};
}
std::string decodeLegacy(std::string_view text) {
    const bool utf8 =
        text.empty() || MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(),
                                            static_cast<int>(text.size()), nullptr, 0) > 0;
    return utf8 ? std::string(text) : encode(decode(text, CP_ACP), 0);
}
} // namespace cerise
