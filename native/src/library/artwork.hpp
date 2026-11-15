#pragma once
#include "core/common.hpp"
#include <cstdint>
#include <span>

namespace cerise {
// Publishes an image as a JPEG that fits within limit × limit. JPEGs that already fit are kept
// byte for byte; others are decoded, scaled down when needed and re-encoded.
void writeArtwork(std::span<const std::uint8_t> image, unsigned limit, const fs::path& target);
} // namespace cerise
