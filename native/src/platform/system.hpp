#pragma once
#include "core/common.hpp"
#include <cstdio>

namespace cerise {
/// Identifies a file across renames and moves within its volume.
std::string fileIdentity(const fs::path& file);
unsigned long processId();
/// Yields CPU, disk and memory to other work for the rest of the calling thread's life.
void enterBackgroundMode();
/// Opens an inherited file descriptor for writing; null when it is unavailable.
std::FILE* openDescriptor(int descriptor);
} // namespace cerise
