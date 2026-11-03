#include "server.hpp"
#include "common.hpp"
#include "library.hpp"
#include "player.hpp"
#include <array>
#include <condition_variable>
#include <deque>
#include <expected>
#include <mutex>
#include <print>

namespace cerise {
namespace {
struct Request {
    Json id;
    std::string method;
    Json args;
    std::uint64_t session = 0;
};
class Queue {
    std::mutex mutex_;
    std::condition_variable_any condition_;
    std::deque<Request> pending_;

  public:
    void push(Request request) {
        const std::lock_guard lock(mutex_);
        pending_.push_back(std::move(request));
        condition_.notify_one();
    }
    std::optional<Request> pop(std::stop_token stop) {
        std::unique_lock lock(mutex_);
        condition_.wait_for(lock, stop, std::chrono::milliseconds(30),
                            [&] { return !pending_.empty(); });
        if (stop.stop_requested() || pending_.empty())
            return std::nullopt;
        auto item = std::move(pending_.front());
        pending_.pop_front();
        return item;
    }
};
} // namespace
int serve(int argc, char* argv[]) {
    if (argc < 4)
        throw Error("INVALID_INPUT",
                    "Usage: cerise-core --serve data-directory tools-directory [--null-audio]");
    const auto data = path(argv[2]), tools = path(argv[3]);
    if (!data.is_absolute() || !tools.is_absolute())
        throw Error("INVALID_INPUT", "Native directories must be absolute");
    std::mutex output;
    const auto write = [&](const Json& value) {
        const std::lock_guard lock(output);
        std::println("{}", value.dump(-1, ' ', false, Json::error_handler_t::replace));
        std::fflush(stdout);
    };
    std::atomic_bool stopping{false};
    std::atomic<std::uint64_t> latest{0};
    const auto emit = [&](std::string_view event, const Json& payload) {
        if (event == "audio:ended" && payload.get<std::uint64_t>() < latest.load())
            return;
        if (payload.is_object() && payload.contains("session_id") &&
            payload["session_id"].get<std::uint64_t>() < latest.load())
            return;
        write({{"event", event}, {"payload", payload}});
    };
    const auto reply = [&](const Request& request, const std::expected<Json, Error>& value) {
        if (value)
            write({{"id", request.id}, {"ok", true}, {"value", *value}});
        else
            write({{"id", request.id},
                   {"ok", false},
                   {"error", {{"code", value.error().code}, {"message", value.error().what()}}}});
    };
    Queue libraryQueue, audioQueue, scanQueue;
    Library libraryRepository(data, tools, emit);
    Library scanRepository(data, tools, emit);
    std::jthread library([&](std::stop_token stop) {
        try {
            auto& repository = libraryRepository;
            while (!stop.stop_requested())
                if (const auto request = libraryQueue.pop(stop)) {
                    try {
                        reply(*request,
                              repository.dispatch(request->method, request->args, stopping));
                    } catch (const Error& error) {
                        reply(*request, std::unexpected(error));
                    } catch (const std::exception& error) {
                        reply(*request, std::unexpected(Error("INVALID_INPUT", error.what())));
                    }
                }
        } catch (const std::exception& error) {
            write({{"fatal", error.what()}});
            stopping.store(true);
        }
    });
    std::jthread scanner([&](std::stop_token stop) {
        try {
            auto& repository = scanRepository;
            while (!stop.stop_requested())
                if (const auto request = scanQueue.pop(stop)) {
                    try {
                        reply(*request,
                              repository.dispatch(request->method, request->args, stopping));
                    } catch (const Error& error) {
                        reply(*request, std::unexpected(error));
                    } catch (const std::exception& error) {
                        reply(*request, std::unexpected(Error("INVALID_INPUT", error.what())));
                    }
                }
        } catch (const std::exception& error) {
            write({{"fatal", error.what()}});
            stopping.store(true);
        }
    });
    std::jthread audio([&](std::stop_token stop) {
        try {
            Player player(tools, emit, argc > 4 && std::string_view(argv[4]) == "--null-audio");
            while (!stop.stop_requested()) {
                if (const auto request = audioQueue.pop(stop)) {
                    try {
                        if (request->session != 0 && request->session != latest.load())
                            throw Error("CANCELLED", "Superseded audio load");
                        const auto result =
                            player.dispatch(request->method, request->args, request->session);
                        if (request->session != 0 && request->session != latest.load()) {
                            player.dispatch("audio.stop", {}, 0);
                            throw Error("CANCELLED", "Superseded audio load");
                        }
                        reply(*request, result);
                    } catch (const Error& error) {
                        reply(*request, std::unexpected(error));
                    } catch (const std::exception& error) {
                        reply(*request, std::unexpected(Error("DECODE", error.what())));
                    }
                }
                player.tick();
            }
        } catch (const std::exception& error) {
            write({{"fatal", error.what()}});
            stopping.store(true);
        }
    });
    std::array<char, 16384> buffer{};
    std::string line;
    while (!stopping.load() && std::fgets(buffer.data(), static_cast<int>(buffer.size()), stdin)) {
        line += buffer.data();
        if (line.size() > 8 * 1024 * 1024)
            throw Error("INVALID_INPUT", "Native request exceeds 8 MiB");
        if (line.empty() || line.back() != '\n')
            continue;
        Json id = nullptr;
        try {
            const auto message = Json::parse(line);
            id = message.at("id");
            Request request{id, message.at("method").get<std::string>(),
                            message.value("args", Json::object()), 0};
            if (!id.is_number_unsigned() && !id.is_number_integer())
                throw Error("INVALID_INPUT", "Request ID must be numeric");
            if (request.method == "shutdown") {
                reply(request, Json{});
                break;
            }
            if (request.method == "audio.beginLoad") {
                reply(request, ++latest);
            } else if (request.method == "audio.load" || request.method == "audio.play") {
                request.session = request.args.at("session").get<std::uint64_t>();
                if (request.session == 0 || request.session > latest.load())
                    throw Error("INVALID_INPUT", "Invalid playback session");
                audioQueue.push(std::move(request));
            } else if (request.method == "audio.stop") {
                ++latest;
                audioQueue.push(std::move(request));
            } else if (request.method.starts_with("audio.") && request.method != "audio.lyrics")
                audioQueue.push(std::move(request));
            else if (request.method == "library.scanLibrary" ||
                     request.method == "library.refreshLibrary" ||
                     request.method == "library.addFolder")
                scanQueue.push(std::move(request));
            else
                libraryQueue.push(std::move(request));
        } catch (const std::exception& error) {
            write({{"id", id},
                   {"ok", false},
                   {"error", {{"code", "INVALID_INPUT"}, {"message", error.what()}}}});
        }
        line.clear();
    }
    stopping.store(true);
    library.request_stop();
    scanner.request_stop();
    audio.request_stop();
    library.join();
    scanner.join();
    audio.join();
    return 0;
}
} // namespace cerise
