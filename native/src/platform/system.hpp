#pragma once
#include "core/common.hpp"
#include <cstdint>
#include <cstdio>

namespace cerise {
/// Identifies a file across renames and moves within its volume.
std::string fileIdentity(const fs::path& file);
unsigned long processId();
/// How far local time is ahead of UTC now.
std::int64_t utcOffsetMinutes();
/// Yields CPU, disk and memory to other work for the rest of the calling thread's life.
void enterBackgroundMode();
/// Keeps the timed waits of the calling thread punctual for the rest of its life.
void enterPlaybackMode();
/// Opens an inherited file descriptor for writing; null when it is unavailable.
std::FILE* openDescriptor(int descriptor);
} // namespace cerise
