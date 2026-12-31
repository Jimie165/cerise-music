#pragma once
#include <optional>
#include <string>
#include <string_view>

namespace cerise {
/// Invalid sequences become U+FFFD.
std::u16string toUtf16(std::string_view text);
/// Nothing when the text holds an unpaired surrogate.
std::optional<std::string> toUtf8(std::u16string_view text);
/// Simple lowercase mapping that does not depend on the user's locale.
std::u16string lowercase(std::u16string_view text);
/// Returns valid UTF-8 unchanged and reads anything else in the system's legacy encoding.
std::string decodeLegacy(std::string_view text);
} // namespace cerise
