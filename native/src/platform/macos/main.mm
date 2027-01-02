#include "app/server.hpp"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <print>
#include <span>
#include <string_view>
#include <thread>

#import <AppKit/AppKit.h>

namespace {
int run(int argc, char* argv[]) noexcept {
    try {
        return cerise::serve(argc, argv);
    } catch (const std::exception& error) {
        // The fallback cannot throw while reporting a failed protocol write.
        std::fputs(error.what(), stderr);
        std::fputs("\n", stderr);
        return 1;
    }
}
} // namespace

int main(int argc, char* argv[]) {
    const std::span arguments(argv, static_cast<std::size_t>(argc));
    if (argc < 2 || std::string_view{arguments[1]} != "--serve") {
        std::println(stderr, "Usage: cerise-core --serve data-directory [--null-audio]");
        return 2;
    }
    // Without an output there are no system media controls, which are all the event loop is for.
    if (std::ranges::any_of(arguments, [](const char* argument) {
            return std::string_view{argument} == "--null-audio";
        }))
        return run(argc, argv);
    @autoreleasepool {
        // Media keys arrive on the main thread's event loop. No Dock icon or menu bar.
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        // Without a window in front, App Nap would slow playback down.
        const id activity = [NSProcessInfo.processInfo
            beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep
                              reason:@"Audio playback"];
        std::jthread server([argc, argv] { std::exit(run(argc, argv)); });
        [NSApp run];
        [NSProcessInfo.processInfo endActivity:activity];
    }
}
