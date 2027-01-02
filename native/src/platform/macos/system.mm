#include "platform/system.hpp"
#include <ctime>
#include <format>
#include <pthread/qos.h>
#include <sys/stat.h>
#include <unistd.h>

#import <Foundation/Foundation.h>

namespace cerise {
std::string fileIdentity(const fs::path& file) {
    struct stat status{};
    if (stat(file.c_str(), &status) != 0)
        throw Error("FILESYSTEM", "Cannot read file identity");
    @autoreleasepool {
        // Device numbers can change whenever a volume is mounted; its UUID does not. Network
        // volumes may have none.
        NSString* volume = nil;
        [[NSURL fileURLWithPath:@(file.c_str())] getResourceValue:&volume
                                                           forKey:NSURLVolumeUUIDStringKey
                                                            error:nil];
        return std::format(
            "{}:{}:{}:{}", volume ? std::string(volume.UTF8String) : std::to_string(status.st_dev),
            status.st_ino, status.st_birthtimespec.tv_sec, status.st_birthtimespec.tv_nsec);
    }
}
unsigned long processId() { return static_cast<unsigned long>(getpid()); }
std::int64_t utcOffsetMinutes() {
    const auto now = std::time(nullptr);
    std::tm local{};
    localtime_r(&now, &local);
    return local.tm_gmtoff / 60;
}
void enterBackgroundMode() { pthread_set_qos_class_self_np(QOS_CLASS_BACKGROUND, 0); }
// At the default class the system may delay a wait by tens of milliseconds to save power.
void enterPlaybackMode() { pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0); }
std::FILE* openDescriptor(int descriptor) { return fdopen(descriptor, "w"); }
} // namespace cerise
