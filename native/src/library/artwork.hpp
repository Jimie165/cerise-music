#pragma once
#include "core/common.hpp"
#include <cstdint>
#include <optional>
#include <span>

namespace cerise {
// With no limit, preserve browser-supported images byte for byte and use their actual extension.
fs::path writeArtwork(std::span<const std::uint8_t> image, std::optional<unsigned> limit,
                      fs::path target);
} // namespace cerise
