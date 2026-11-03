#include "common.hpp"
#include "server.hpp"
#include <cstdio>
#include <exception>
#include <print>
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
    if (argc > 1 && std::string_view{argv[1]} == "--serve")
        return cerise::serve(argc, argv);
    if (argc != 2 || std::string_view{argv[1]} != "--probe") {
        std::println(stderr, "Usage: cerise-core --probe");
        return 2;
    }
    constexpr auto handshake =
        R"({"protocolVersion":1,"engine":"cerise-core","cppStandard":23,"capabilities":["probe"],"snapshot":{"sessionId":0,"revision":0,"status":"idle","source":null,"positionSeconds":0,"durationSeconds":null,"volume":1,"buffering":false,"outputUnavailable":false}})";
    std::println("{}", handshake);
} catch (const std::exception& error) {
    // The fallback cannot throw while reporting a failed protocol write.
    std::fputs(error.what(), stderr);
    std::fputs("\n", stderr);
    return 1;
}
