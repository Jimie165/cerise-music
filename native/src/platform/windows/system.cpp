#include "platform/system.hpp"
#include <chrono>
#include <format>
#include <windows.h>

namespace cerise {
std::string fileIdentity(const fs::path& file) {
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
    return std::format("{}:{}:{}:{}:{}", identity.dwVolumeSerialNumber, identity.nFileIndexHigh,
                       identity.nFileIndexLow, identity.ftCreationTime.dwHighDateTime,
                       identity.ftCreationTime.dwLowDateTime);
}
unsigned long processId() { return GetCurrentProcessId(); }
std::int64_t utcOffsetMinutes() {
    const auto info = std::chrono::current_zone()->get_info(std::chrono::system_clock::now());
    return std::chrono::duration_cast<std::chrono::minutes>(info.offset).count();
}
void enterBackgroundMode() { SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN); }
// Short waits are not delayed here.
void enterPlaybackMode() {}
std::FILE* openDescriptor(int descriptor) { return _fdopen(descriptor, "w"); }
} // namespace cerise
