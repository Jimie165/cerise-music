#include "app/server.hpp"
#include "audio/player.hpp"
#include "audio/volume_balance.hpp"
#include "core/common.hpp"
#include "library/library.hpp"
#include <array>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <expected>
#include <map>
#include <mutex>
#include <optional>
#include <print>
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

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
    std::optional<Request> pop(std::stop_token stop,
                               std::chrono::milliseconds timeout = std::chrono::milliseconds(30)) {
        std::unique_lock lock(mutex_);
        condition_.wait_for(lock, stop, timeout, [&] { return !pending_.empty(); });
        if (stop.stop_requested() || pending_.empty())
            return std::nullopt;
        auto item = std::move(pending_.front());
        pending_.pop_front();
        return item;
    }
};
} // namespace
int serve(int argc, char* argv[]) {
    if (argc < 3)
        throw Error("INVALID_INPUT", "Usage: cerise-core --serve data-directory [--null-audio]");
    const auto data = path(argv[2]);
    if (!data.is_absolute())
        throw Error("INVALID_INPUT", "Data directory must be absolute");
    // RPC responses use their own inherited pipe (fd 3). System media transforms write
    // diagnostics through stdout handles cached by other CRTs, so stdout is never closed or
    // redirected: a closed handle value can be reused by the database file.
    auto* const pipe = _fdopen(3, "w");
    if (!pipe)
        throw Error("PROTOCOL", "Native response pipe (fd 3) is unavailable");
    const std::unique_ptr<FILE, decltype(&std::fclose)> protocol(pipe, &std::fclose);
    std::mutex output;
    const auto write = [&](const Json& value) {
        const auto line = value.dump(-1, ' ', false, Json::error_handler_t::replace);
        const std::lock_guard lock(output);
        std::println(protocol.get(), "{}", line);
        std::fflush(protocol.get());
    };
    std::atomic_bool stopping{false};
    std::atomic<std::uint64_t> latest{0}, serial{0};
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
    Queue libraryQueue, audioQueue, scanQueue, profileQueue;
    std::atomic_bool volumeBalance{false};
    // Measurements from playback, written by the loudness thread so SQLite never holds up audio.
    // Until written, the latest one per key also answers lookups, so a replay right away (while
    // the thread measures a song or waits for the database) already uses it.
    struct {
        std::mutex mutex;
        std::condition_variable_any ready;
        std::deque<Json> items;
        std::map<std::string, Json> unsaved;
        // Online songs downloaded ahead of playback; each request is answered when its job ends.
        std::deque<Request> online;
        // Measurements the loudness thread stored, for the audio thread to offer the queued track.
        std::deque<Json> landed;
    } loudnessWrites;
    Library libraryRepository(data, emit);
    Library scanRepository(data, emit);
    Library profileRepository(data, emit);
    // Close listens left open by a run that never shut down, before any request is served.
    libraryRepository.dispatch("history.recoverListens", {}, stopping);
    const auto serveLibrary = [&](Queue& queue, Library& repository) {
        return std::jthread([&](std::stop_token stop) {
            try {
                while (!stop.stop_requested())
                    if (const auto request = queue.pop(stop)) {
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
    };
    auto library = serveLibrary(libraryQueue, libraryRepository);
    auto scanner = serveLibrary(scanQueue, scanRepository);
    // Its first request reads weeks of activity, which must not hold up opening an album.
    auto profiler = serveLibrary(profileQueue, profileRepository);
    std::jthread audio([&](std::stop_token stop) {
        try {
            Player player(emit, argc > 3 && std::string_view(argv[3]) == "--null-audio");
            // The audio thread owns the listening history, since only it sees what was heard.
            Library historyRepository(data, emit);
            const auto record = [&](std::string_view method, const Json& args) -> Json {
                try {
                    return historyRepository.dispatch(method, args, stopping);
                } catch (const std::exception& error) {
                    // History must never interrupt playback; report the failure instead.
                    emit("history:error", {{"method", method}, {"message", error.what()}});
                    return nullptr;
                }
            };
            player.findLoudness = [&](const std::string& key) -> Player::StoredLoudness {
                try {
                    // The unsaved snapshot comes first: a measurement stored and dropped from it
                    // meanwhile is then found by the database read that follows.
                    Json unsaved;
                    {
                        const std::lock_guard lock(loudnessWrites.mutex);
                        if (const auto found = loudnessWrites.unsaved.find(key);
                            found != loudnessWrites.unsaved.end())
                            unsaved = found->second;
                    }
                    const auto row =
                        historyRepository.dispatch("loudness.get", {{"key", key}}, stopping);
                    Player::StoredLoudness result{std::nullopt, row.at("stamp").get<std::string>()};
                    if (!unsaved.is_null() && unsaved.at("stamp") == result.stamp)
                        result.loudness = Loudness{unsaved.at("lufs").get<double>(),
                                                   unsaved.at("peak").get<double>()};
                    else if (row.contains("lufs")) {
                        const auto& peak = row.at("peak");
                        result.loudness = Loudness{
                            row.at("lufs").get<double>(), peak.is_null() ? 0 : peak.get<double>(),
                            row.at("measured").get<bool>() ? LoudnessSource::measured
                                                           : LoudnessSource::typical};
                    }
                    return result;
                } catch (const std::exception& error) {
                    std::println(stderr, "[audio-balance] {}", error.what());
                    return {};
                }
            };
            player.saveLoudness = [&](const std::string& key, const std::string& stamp,
                                      const Loudness& loudness) {
                {
                    const std::lock_guard lock(loudnessWrites.mutex);
                    Json item{{"key", key},
                              {"stamp", stamp},
                              {"lufs", loudness.lufs},
                              {"peak", loudness.peak}};
                    loudnessWrites.unsaved[key] = item;
                    loudnessWrites.items.push_back(std::move(item));
                }
                loudnessWrites.ready.notify_one();
            };
            struct Listen {
                std::uint64_t session;
                Json info;
                std::string path;
                std::int64_t startMs, durationMs, maxMs;
                bool begun = false;
                Json row = nullptr;
                int seeks = 0, pauses = 0;
                int controlSequence = 0, segmentSequence = 0, droppedControls = 0,
                    droppedSegments = 0;
                // Audio already heard before recording was switched or cleared.
                std::int64_t heardBase = 0;
                std::chrono::steady_clock::time_point checkpoint{};
                Json segments = Json::array(), controls = Json::array();
                std::int64_t segmentStart = -1, segmentHeard = 0;
            };
            std::optional<Listen> listen;
            struct TailListen {
                Json values;
                std::int64_t base, heard, position;
                int sequence;
            };
            std::optional<TailListen> tailListen;
            std::uint64_t confirmedAdvance = 0;
            auto seenRevision = Library::historyRevision();
            const auto ms = [](double seconds) {
                return static_cast<std::int64_t>(seconds * 1000);
            };
            const auto beginRow = [&] {
                listen->row = record("history.beginListen",
                                     {{"session", listen->session},
                                      {"path", listen->path},
                                      {"history", listen->info},
                                      {"start_position_ms", listen->startMs},
                                      {"listened_ms", player.listenedMs() - listen->heardBase},
                                      {"duration_ms", listen->durationMs}});
                listen->checkpoint = std::chrono::steady_clock::now();
            };
            const auto closeSegment = [&] {
                if (!listen)
                    return;
                const auto heard = player.listenedMs();
                if (listen->segmentStart >= 0 && heard > listen->segmentHeard)
                    listen->segments.push_back({{"sequence", listen->segmentSequence++},
                                                {"from_ms", listen->segmentStart},
                                                {"to_ms", ms(player.position())},
                                                {"output_ms", heard - listen->segmentHeard}});
                if (listen->segments.size() > 256) {
                    listen->segments.erase(listen->segments.begin());
                    ++listen->droppedSegments;
                }
                listen->segmentStart = ms(player.position());
                listen->segmentHeard = heard;
            };
            const auto progress = [&] {
                closeSegment();
                return Json{{"id", listen->row},
                            {"listened_ms", player.listenedMs() - listen->heardBase},
                            {"max_position_ms", listen->maxMs},
                            {"seek_count", listen->seeks},
                            {"pause_count", listen->pauses},
                            {"details",
                             {{"schema_version", 1},
                              {"controls_dropped", listen->droppedControls},
                              {"segments_dropped", listen->droppedSegments},
                              {"end_position_ms", ms(player.position())},
                              {"segments", listen->segments},
                              {"controls", listen->controls}}}};
            };
            const auto finish = [&](std::string_view reason) {
                if (listen && !listen->row.is_null()) {
                    auto values = progress();
                    values["end_reason"] = reason;
                    record("history.updateListen", values);
                }
                listen.reset();
            };
            const auto updateTail = [&](const Json& tail, std::string_view reason) {
                Json& values = tailListen->values;
                const auto heard = tail.at("listened_ms").get<std::int64_t>();
                const auto position = tail.at("position_ms").get<std::int64_t>();
                values["listened_ms"] = heard - tailListen->base;
                values["max_position_ms"] =
                    std::max(values.at("max_position_ms").get<std::int64_t>(), position);
                values["end_reason"] = reason;
                values["details"]["end_position_ms"] = position;
                if (heard > tailListen->heard)
                    values["details"]["segments"].push_back(
                        {{"sequence", tailListen->sequence},
                         {"from_ms", tailListen->position},
                         {"to_ms", position},
                         {"output_ms", heard - tailListen->heard}});
                record("history.updateListen", values);
            };
            // `force` settles a tail that must be replaced before it finished on its own.
            const auto settleTail = [&](bool force = false) {
                if (!force && Library::historyRevision() != seenRevision)
                    return;
                const auto tail = player.retiredSnapshot();
                if (!tail || (!force && !tail->at("done").get<bool>()))
                    return;
                if (tailListen)
                    updateTail(*tail, tail->at("reason").get<std::string>());
                tailListen.reset();
                player.releaseRetired();
            };
            const auto current = [&] { return listen && listen->session == player.session(); };
            const auto syncHistory = [&] {
                // Switching or clearing recording resets the row. Wait for new audio before
                // beginning another listen, so a paused session cannot create an empty row.
                if (const auto revision = Library::historyRevision(); revision != seenRevision) {
                    seenRevision = revision;
                    const auto settings = record("history.getSettings", {});
                    const bool enabled = settings.is_object() && settings.at("enabled").get<bool>();
                    if (tailListen) {
                        if (!enabled) {
                            if (const auto tail = player.retiredSnapshot())
                                updateTail(*tail, "history_off");
                        }
                        tailListen.reset();
                    }
                    if (current()) {
                        if (!enabled && !listen->row.is_null()) {
                            auto values = progress();
                            values["end_reason"] = "history_off";
                            record("history.updateListen", values);
                        }
                        if (player.advanced()) {
                            listen.reset();
                            return;
                        }
                        listen->row = nullptr;
                        listen->begun = false;
                        listen->heardBase = player.listenedMs();
                        listen->startMs = listen->maxMs = ms(player.position());
                        listen->seeks = listen->pauses = 0;
                        listen->segments = Json::array();
                        listen->controls = Json::array();
                        listen->segmentStart = ms(player.position());
                        listen->segmentHeard = player.listenedMs();
                    }
                }
            };
            while (!stop.stop_requested()) {
                const auto request = audioQueue.pop(
                    stop, std::chrono::milliseconds(player.spatialTransitionActive() ? 10 : 30));
                const bool held =
                    player.advanced() ||
                    (request &&
                     (request->method == "audio.queueNext" ||
                      request->method == "audio.setMixPlan" ||
                      request->method == "audio.setAutoMix" || request->method == "audio.load" ||
                      request->method == "audio.play" || request->method == "audio.stop" ||
                      request->method == "audio.seek" || request->method == "audio.setOutput"));
                if (held)
                    player.holdNext();
                syncHistory();
                settleTail();
                if (player.advanced()) {
                    player.drainRetired();
                    // advance() replaces the retiring deck, so an unreleased tail closes first.
                    settleTail(true);
                    if (current()) {
                        listen->maxMs = std::max(listen->maxMs, ms(player.position()));
                        if (!listen->begun && player.listenedMs() > listen->heardBase)
                            beginRow();
                    }
                    if (listen && !listen->row.is_null()) {
                        auto values = progress();
                        tailListen =
                            TailListen{std::move(values), listen->heardBase, player.listenedMs(),
                                       ms(player.position()), listen->segmentSequence};
                    }
                    listen.reset();
                    auto expected = player.session();
                    const auto session = ++serial;
                    latest.compare_exchange_strong(expected, session);
                    const auto args = player.advance(session);
                    const auto info = args.value("history", Json{{"trigger", "auto"},
                                                                 {"context_type", nullptr},
                                                                 {"context_ref", nullptr},
                                                                 {"user_queued", false},
                                                                 {"shuffle", false},
                                                                 {"repeat_mode", "off"}});
                    const auto entry = args.value("mix_entry", 0.0);
                    listen = Listen{player.session(),      info,
                                    player.identity(),     ms(entry),
                                    ms(player.duration()), ms(player.position())};
                    if (player.listenedMs() > 0) {
                        listen->begun = true;
                        listen->segmentStart = ms(entry);
                        beginRow();
                    }
                }
                if (request) {
                    try {
                        if (request->session != 0 && request->session != latest.load())
                            throw Error("CANCELLED", "Superseded audio load");
                        const auto& method = request->method;
                        const bool load = method == "audio.load" || method == "audio.play";
                        // The command that actually executes decides how the open listen ended.
                        // Its reason is trusted only when it targeted that listen's session.
                        if (listen && (method == "audio.stop" ||
                                       (load && request->session != listen->session))) {
                            const auto info = method == "audio.stop"
                                                  ? request->args
                                                  : request->args.value("history", Json::object());
                            const auto expected = info.value("expected_session", std::uint64_t{});
                            // The song a load is about to play, in the form Player::identity uses.
                            const auto target = [&] {
                                if (request->args.contains("identity"))
                                    return request->args.at("identity").get<std::string>();
                                std::error_code error;
                                const auto file = fs::weakly_canonical(
                                    path(request->args.at("path").get<std::string>()), error);
                                return error ? std::string{} : utf8(file);
                            };
                            if (expected != listen->session)
                                finish("interrupted");
                            // Moving on to the same song again (a duplicate queue entry or a
                            // restart) replays it; it is not leaving the song.
                            else if (load && target() == listen->path)
                                finish("replay");
                            else
                                finish(info.value(
                                    "end_reason",
                                    std::string(method == "audio.stop" ? "stop" : "switch")));
                        }
                        const bool wasPlaying = player.snapshot().at("status") == "playing";
                        auto before = player.snapshot();
                        for (const auto* key :
                             {"path", "session_id", "quality", "duration", "buffering"})
                            before.erase(key);
                        const bool control =
                            current() && listen->begun &&
                            (load || method == "audio.seek" || method == "audio.pause" ||
                             method == "audio.resume" || method == "audio.setVolume" ||
                             method == "audio.setOutput");
                        if (control)
                            closeSegment();
                        const auto result =
                            player.dispatch(method, request->args, request->session);
                        if (control && current()) {
                            auto after = player.snapshot();
                            for (const auto* key :
                                 {"path", "session_id", "quality", "duration", "buffering"})
                                after.erase(key);
                            listen->controls.push_back(
                                {{"sequence", listen->controlSequence++},
                                 {"method", method},
                                 {"at_ms", std::chrono::duration_cast<std::chrono::milliseconds>(
                                               std::chrono::system_clock::now().time_since_epoch())
                                               .count()},
                                 {"before", before},
                                 {"after", after}});
                            listen->segmentStart = ms(player.position());
                            listen->segmentHeard = player.listenedMs();
                            if (listen->controls.size() >= 64 && !listen->row.is_null()) {
                                if (record("history.updateListen", progress()) == true) {
                                    listen->controls = Json::array();
                                    listen->segments = Json::array();
                                }
                            }
                            if (listen->controls.size() > 256) {
                                listen->controls.erase(listen->controls.begin());
                                ++listen->droppedControls;
                            }
                        }
                        if (request->session != 0 && request->session != latest.load()) {
                            player.dispatch("audio.stop", {}, 0);
                            throw Error("CANCELLED", "Superseded audio load");
                        }
                        if (method == "audio.confirmAdvance" && result == true &&
                            confirmedAdvance != player.session()) {
                            confirmedAdvance = player.session();
                            if (current())
                                listen->info = request->args.at("history");
                            record("history.updateListenContext",
                                   {{"session", player.session()},
                                    {"history", request->args.at("history")}});
                        }
                        if (load && !current() && request->args.contains("history"))
                            listen = Listen{
                                request->session,      request->args.at("history"),
                                player.identity(),     ms(request->args.value("position", 0.0)),
                                ms(player.duration()), ms(request->args.value("position", 0.0))};
                        else if (current() && method == "audio.seek") {
                            // A seek before any audio is heard (resuming at a saved position)
                            // sets where the listen starts; it is not a seek within it.
                            if (listen->begun)
                                ++listen->seeks;
                            else
                                listen->startMs = listen->maxMs = ms(player.position());
                        } else if (current() && method == "audio.pause" && wasPlaying) {
                            ++listen->pauses;
                            listen->checkpoint = {};
                        }
                        syncHistory();
                        settleTail();
                        reply(*request, result);
                    } catch (const Error& error) {
                        reply(*request, std::unexpected(error));
                    } catch (const std::exception& error) {
                        reply(*request, std::unexpected(Error("DECODE", error.what())));
                    }
                }
                std::deque<Json> landed;
                {
                    const std::lock_guard lock(loudnessWrites.mutex);
                    landed.swap(loudnessWrites.landed);
                }
                for (const auto& item : landed)
                    player.takeMeasurement(
                        item.at("key").get<std::string>(), item.at("stamp").get<std::string>(),
                        {item.at("lufs").get<double>(), item.at("peak").get<double>()});
                const auto outcome = player.tick();
                syncHistory();
                settleTail();
                if (held)
                    player.armNext();
                if (current()) {
                    listen->maxMs = std::max(listen->maxMs, ms(player.position()));
                    // A listen exists only once audio has actually reached the output.
                    if (!listen->begun && player.listenedMs() > listen->heardBase) {
                        listen->begun = true;
                        if (listen->segmentStart < 0)
                            listen->segmentStart = listen->startMs;
                        beginRow();
                    } else if (!listen->row.is_null() &&
                               std::chrono::steady_clock::now() - listen->checkpoint >=
                                   std::chrono::seconds(15)) {
                        if (record("history.updateListen", progress()) == true) {
                            listen->controls = Json::array();
                            listen->segments = Json::array();
                        }
                        listen->checkpoint = std::chrono::steady_clock::now();
                    }
                }
                if (outcome && current()) {
                    if (outcome->reason == "completed" || listen->begun)
                        finish(outcome->reason);
                    else {
                        // Failed before any audio was heard: a playback error, not a listen.
                        record("history.recordPlaybackError", {{"session", listen->session},
                                                               {"path", listen->path},
                                                               {"history", listen->info},
                                                               {"code", "DECODE"},
                                                               {"message", outcome->message}});
                        listen.reset();
                    }
                }
            }
            syncHistory();
            player.endTransition("app_exit");
            settleTail();
            finish("app_exit");
        } catch (const std::exception& error) {
            write({{"fatal", error.what()}});
            stopping.store(true);
        }
    });
    // Saves playback measurements, and measures library songs ahead of playback while volume
    // balance is on.
    std::jthread loudness([&](std::stop_token stop) {
        SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
        // Waits, but wakes early for a measurement to save.
        const auto rest = [&](std::chrono::seconds duration) {
            std::unique_lock lock(loudnessWrites.mutex);
            loudnessWrites.ready.wait_for(lock, stop, duration, [&] {
                return !loudnessWrites.items.empty() || !loudnessWrites.online.empty();
            });
        };
        try {
            // Answers every job still waiting: dropped while balance is off, or at shutdown.
            const auto dropOnline = [&] {
                std::deque<Request> dropped;
                {
                    const std::lock_guard lock(loudnessWrites.mutex);
                    dropped.swap(loudnessWrites.online);
                }
                for (const auto& request : dropped)
                    reply(request, nullptr);
            };
            // Keeps retrying: only this thread answers measurement requests.
            std::optional<Library> opened;
            while (!opened && !stop.stop_requested()) {
                try {
                    opened.emplace(data, emit);
                } catch (const std::exception& error) {
                    std::println(stderr, "[audio-balance] {}", error.what());
                    // A second, or less when stopping.
                    std::unique_lock lock(loudnessWrites.mutex);
                    loudnessWrites.ready.wait_for(lock, stop, std::chrono::seconds(1),
                                                  [] { return false; });
                }
            }
            if (!opened) {
                dropOnline();
                return;
            }
            auto& repository = *opened;
            const auto save = [&] {
                for (;;) {
                    Json item;
                    {
                        const std::lock_guard lock(loudnessWrites.mutex);
                        if (loudnessWrites.items.empty())
                            return;
                        item = std::move(loudnessWrites.items.front());
                        loudnessWrites.items.pop_front();
                    }
                    try {
                        repository.dispatch("loudness.set", item, stopping);
                    } catch (const std::exception& error) {
                        // Kept for lookups during this run; it is measured again after a restart.
                        std::println(stderr, "[audio-balance] {}", error.what());
                        continue;
                    }
                    // Stored (or rejected as outdated): the database answers from now on, unless a
                    // newer measurement of the key is still waiting.
                    const std::lock_guard lock(loudnessWrites.mutex);
                    if (const auto unsaved =
                            loudnessWrites.unsaved.find(item.at("key").get<std::string>());
                        unsaved != loudnessWrites.unsaved.end() && unsaved->second == item)
                        loudnessWrites.unsaved.erase(unsaved);
                }
            };
            const auto takeOnline = [&] {
                const std::lock_guard lock(loudnessWrites.mutex);
                std::optional<Request> request;
                if (!loudnessWrites.online.empty()) {
                    request = std::move(loudnessWrites.online.front());
                    loudnessWrites.online.pop_front();
                }
                return request;
            };
            const auto onlineWaiting = [&] {
                const std::lock_guard lock(loudnessWrites.mutex);
                return !loudnessWrites.online.empty();
            };
            // Stores a measurement and offers it to the queued track.
            const auto store = [&](const Json& item) {
                if (!repository.dispatch("loudness.set", item, stopping).get<bool>() ||
                    item.at("lufs").is_null())
                    return;
                const std::lock_guard lock(loudnessWrites.mutex);
                loudnessWrites.landed.push_back(item);
            };
            const auto measureOnline = [&](const Json& item) {
                const auto key = item.at("key").get<std::string>();
                const auto file = item.at("path").get<std::string>();
                // Playback may have measured the song since it was handed over.
                const auto stored = repository.dispatch("loudness.get", {{"key", key}}, stopping);
                if (stored.value("measured", false))
                    return;
                std::optional<Loudness> measured;
                try {
                    measured = measureLoudness(file, stop);
                } catch (const std::exception& error) {
                    // Not recorded, so a later prefetch retries.
                    std::println(stderr, "[audio-balance] {}: {}", key, error.what());
                    return;
                }
                if (!stop.stop_requested())
                    store({{"key", key},
                           {"stamp", stored.at("stamp")},
                           {"lufs", measured ? Json(measured->lufs) : Json()},
                           {"peak", measured ? Json(measured->peak) : Json()}});
            };
            std::chrono::steady_clock::time_point cleaned{};
            while (!stop.stop_requested()) {
                // A failed database call ends only this round; its result is measured again later.
                try {
                    save();
                    if (!volumeBalance.load()) {
                        // The next time balance is turned on starts with a cleanup.
                        cleaned = {};
                        dropOnline();
                        rest(std::chrono::seconds(1));
                        continue;
                    }
                    if (const auto request = takeOnline()) {
                        try {
                            measureOnline(request->args);
                        } catch (const std::exception& error) {
                            reply(*request, std::unexpected(Error("DATABASE", error.what())));
                            throw;
                        }
                        reply(*request, nullptr);
                        continue;
                    }
                    // Checking every local measurement against its file is kept apart from picking
                    // songs, so a large first analysis does not repeat it for each batch.
                    if (const auto now = std::chrono::steady_clock::now();
                        cleaned == std::chrono::steady_clock::time_point{} ||
                        now - cleaned >= std::chrono::minutes(10)) {
                        repository.dispatch("loudness.cleanup", {}, stopping);
                        cleaned = now;
                    }
                    const auto pending = repository.dispatch("loudness.pending", {}, stopping);
                    if (pending.empty()) {
                        // New songs arrive with library scans; there is no need to look often.
                        rest(std::chrono::seconds(30));
                        continue;
                    }
                    for (const auto& row : pending) {
                        // An online song comes next: it is about to be played.
                        if (stop.stop_requested() || !volumeBalance.load() || onlineWaiting())
                            break;
                        save();
                        const auto file = row.at("path").get<std::string>();
                        Json lufs = nullptr, peak = nullptr;
                        try {
                            if (const auto measured = measureLoudness(file, stop)) {
                                lufs = measured->lufs;
                                peak = measured->peak;
                            }
                        } catch (const std::exception& error) {
                            std::println(stderr, "[audio-balance] {}: {}", file, error.what());
                        }
                        // A file that cannot be measured is recorded too, so it is not retried.
                        if (!stop.stop_requested())
                            store({{"key", file},
                                   {"stamp", row.at("stamp")},
                                   {"lufs", lufs},
                                   {"peak", peak}});
                    }
                } catch (const std::exception& error) {
                    std::println(stderr, "[audio-balance] {}", error.what());
                    rest(std::chrono::seconds(1));
                }
            }
            // Stopped only after the audio thread: its last measurements are saved too.
            save();
            dropOnline();
        } catch (const std::exception& error) {
            std::println(stderr, "[audio-balance] {}", error.what());
        }
    });
    std::jthread cleaner([&](std::stop_token stop) {
        std::mutex mutex;
        std::condition_variable_any wake;
        const auto rest = [&](std::chrono::milliseconds duration) {
            std::unique_lock lock(mutex);
            wake.wait_for(lock, stop, duration, [] { return false; });
        };
        // Leaves startup alone, then checks once a day.
        rest(std::chrono::minutes(1));
        while (!stop.stop_requested()) {
            try {
                Library repository(data, emit);
                while (!stop.stop_requested() &&
                       repository.dispatch("history.expire", {}, stopping).get<std::int64_t>() > 0)
                    rest(std::chrono::milliseconds(100));
            } catch (const std::exception& error) {
                std::println(stderr, "[history] {}", error.what());
            }
            rest(std::chrono::days(1));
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
                const auto session = ++serial;
                latest.store(session);
                reply(request, session);
            } else if (request.method == "audio.load" || request.method == "audio.play") {
                request.session = request.args.at("session").get<std::uint64_t>();
                if (request.session == 0 || request.session > latest.load())
                    throw Error("INVALID_INPUT", "Invalid playback session");
                audioQueue.push(std::move(request));
            } else if (request.method == "audio.stop") {
                latest.store(++serial);
                audioQueue.push(std::move(request));
            } else if (request.method.starts_with("audio.") && request.method != "audio.lyrics") {
                if (request.method == "audio.setVolumeBalance")
                    volumeBalance.store(request.args.at("enabled").get<bool>());
                audioQueue.push(std::move(request));
            } else if (request.method == "loudness.measure") {
                // Answered by the loudness thread once the job ends.
                static_cast<void>(request.args.at("path").get<std::string>());
                if (!request.args.at("key").get<std::string>().starts_with("online://"))
                    throw Error("INVALID_INPUT", "Only online songs are measured on request");
                {
                    const std::lock_guard lock(loudnessWrites.mutex);
                    loudnessWrites.online.push_back(std::move(request));
                }
                loudnessWrites.ready.notify_one();
            } else if (request.method == "library.scanLibrary" ||
                       request.method == "library.refreshLibrary" ||
                       request.method == "library.addFolder")
                scanQueue.push(std::move(request));
            else if (request.method == "history.recommendationProfile")
                profileQueue.push(std::move(request));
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
    profiler.request_stop();
    cleaner.request_stop();
    audio.request_stop();
    library.join();
    scanner.join();
    profiler.join();
    cleaner.join();
    audio.join();
    loudness.request_stop();
    loudness.join();
    return 0;
}
} // namespace cerise
