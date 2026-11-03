#include <cstdio>
#include <exception>
#include <print>
#include <string_view>

auto main(int argc, char* argv[]) -> int try {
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
