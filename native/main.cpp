#include "common.hpp"
#include "server.hpp"
#include <cstdio>
#include <exception>
#include <print>
#include <shobjidl.h>
#include <string_view>
#include <vector>

auto wmain(int argc, wchar_t* wide[]) -> int try {
    std::vector<std::string> arguments;
    arguments.reserve(static_cast<std::size_t>(argc));
    for (int i = 0; i < argc; ++i)
        arguments.push_back(cerise::utf8(cerise::fs::path(wide[i])));
    std::vector<char*> pointers;
    for (auto& argument : arguments)
        pointers.push_back(argument.data());
    auto* argv = pointers.data();
    if (argc > 1 && std::string_view{argv[1]} == "--serve") {
        // SMTC resolves the app name and icon from the Start menu shortcut with this ID, which
        // electron-builder's NSIS installer creates from appId. Electron's own ID does not
        // apply to this separate process.
        if (FAILED(SetCurrentProcessExplicitAppUserModelID(L"io.github.jimie165.cerise-music")))
            std::println(stderr, "Cannot set the AppUserModelID");
        return cerise::serve(argc, argv);
    }
    std::println(stderr,
                 "Usage: cerise-core --serve data-directory tools-directory [--null-audio]");
    return 2;
} catch (const std::exception& error) {
    // The fallback cannot throw while reporting a failed protocol write.
    std::fputs(error.what(), stderr);
    std::fputs("\n", stderr);
    return 1;
}
