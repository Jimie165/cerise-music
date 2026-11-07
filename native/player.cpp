#include "player.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <format>
namespace cerise {
namespace {
constexpr ma_uint32 rate = AudioDecoder::rate, channels = AudioDecoder::channels,
                    capacity = rate * 2;
void maChecked(ma_result result) {
    if (result != MA_SUCCESS)
        throw Error("OUTPUT_UNAVAILABLE", ma_result_description(result));
}
} // namespace
Player::Buffer::Buffer() {
    maChecked(ma_pcm_rb_init(ma_format_f32, channels, capacity, nullptr, nullptr, &ring));
}
Player::Buffer::~Buffer() { ma_pcm_rb_uninit(&ring); }
Player::Player(Emit emit, bool nullOutput)
    : emit_(std::move(emit)), nullOutput_(nullOutput), pulse_(rate) {
    const ma_backend backend = ma_backend_null;
    maChecked(ma_context_init(nullOutput_ ? &backend : nullptr, nullOutput_ ? 1U : 0U, nullptr,
                              &context_));
    contextReady_ = true;
    const auto monoResult =
        ma_pcm_rb_init(ma_format_f32, 1, rate / 2, nullptr, nullptr, &monoRing_);
    if (monoResult != MA_SUCCESS) {
        ma_context_uninit(&context_);
        contextReady_ = false;
        maChecked(monoResult);
    }
    monoRingReady_ = true;
    if (!nullOutput_) {
        try {
            systemMedia_ = std::make_unique<SystemMedia>(emit_);
        } catch (const std::exception& error) {
            emit_("smtc:error", {{"message", error.what()}});
        }
    }
}
Player::~Player() {
    stopDecoder();
    if (deviceReady_)
        ma_device_uninit(&device_);
    if (monoRingReady_)
        ma_pcm_rb_uninit(&monoRing_);
    if (contextReady_)
        ma_context_uninit(&context_);
}
void Player::callback(ma_device* device, void* output, const void*, ma_uint32 frameCount) noexcept {
    auto& player = *static_cast<Player*>(device->pUserData);
    auto* samples = static_cast<float*>(output);
    std::fill_n(samples, static_cast<std::size_t>(frameCount) * channels, 0.0F);
    // The epoch is odd while this callback may touch the buffers; it turns odd before
    // playing_ is read, so a waitForCallback after clearing playing_ cannot miss a reader.
    struct Epoch {
        std::atomic<std::uint64_t>& value;
        explicit Epoch(std::atomic<std::uint64_t>& epoch) : value(epoch) { value.fetch_add(1); }
        ~Epoch() { value.fetch_add(1); }
        Epoch(const Epoch&) = delete;
        Epoch& operator=(const Epoch&) = delete;
    } const epoch(player.callbackEpoch_);
    if (!player.playing_.load())
        return;
    auto& buffer = *player.active_.load();
    ma_uint32 copied = 0;
    const bool reactive = player.reactive_.load(std::memory_order_relaxed);
    while (copied < frameCount) {
        ma_uint32 available = frameCount - copied;
        void* source = nullptr;
        if (ma_pcm_rb_acquire_read(&buffer.ring, &available, &source) != MA_SUCCESS ||
            available == 0)
            break;
        const auto* input = static_cast<const float*>(source);
        const auto volume = player.volume_.load(std::memory_order_relaxed);
        // Pre-volume mono for the pulse analysis; frames that do not fit are dropped.
        ma_uint32 monoCount = reactive ? available : 0;
        void* monoTarget = nullptr;
        if (monoCount != 0 &&
            ma_pcm_rb_acquire_write(&player.monoRing_, &monoCount, &monoTarget) != MA_SUCCESS)
            monoCount = 0;
        auto* mono = static_cast<float*>(monoTarget);
        for (ma_uint32 i = 0; i < available; ++i) {
            if (i < monoCount)
                mono[i] = (input[i * channels] + input[i * channels + 1]) * 0.5F;
            samples[(copied + i) * channels] = input[i * channels] * volume;
            samples[(copied + i) * channels + 1] = input[i * channels + 1] * volume;
        }
        if (monoCount != 0)
            ma_pcm_rb_commit_write(&player.monoRing_, monoCount);
        if (ma_pcm_rb_commit_read(&buffer.ring, available) != MA_SUCCESS)
            break;
        copied += available;
    }
    buffer.frames.fetch_add(copied, std::memory_order_relaxed);
    player.listened_.fetch_add(copied, std::memory_order_relaxed);
}
Json Player::outputs() {
    ma_device_info* infos = nullptr;
    ma_uint32 count = 0;
    maChecked(ma_context_get_devices(&context_, &infos, &count, nullptr, nullptr));
    devices_ = Json::array();
    deviceIds_.clear();
    for (ma_uint32 i = 0; i < count; ++i) {
        deviceIds_.push_back(infos[i].id);
        const std::string name = infos[i].name;
        const auto key = std::format("{}:{}", static_cast<unsigned>(context_.backend), name);
        devices_.push_back(
            {{"id", key},
             {"name", name},
             {"is_system_default", infos[i].isDefault != 0},
             {"is_active", activeDevice_ ? *activeDevice_ == key : infos[i].isDefault != 0}});
    }
    return devices_;
}
void Player::createDevice() {
    if (deviceReady_)
        return;
    outputs();
    auto config = ma_device_config_init(ma_device_type_playback);
    config.playback.format = ma_format_f32;
    config.playback.channels = channels;
    config.sampleRate = rate;
    config.dataCallback = callback;
    config.pUserData = this;
    config.notificationCallback = [](const ma_device_notification* notification) noexcept {
        if (notification->type == ma_device_notification_type_interruption_began)
            static_cast<Player*>(notification->pDevice->pUserData)->unavailable_.store(true);
    };
    activeDevice_.reset();
    if (preference_) {
        for (std::size_t i = 0; i < devices_.size(); ++i)
            if (devices_[i]["id"] == *preference_) {
                config.playback.pDeviceID = &deviceIds_[i];
                activeDevice_ = *preference_;
                break;
            }
        if (!activeDevice_)
            throw Error("OUTPUT_UNAVAILABLE", "Selected audio output is unavailable");
    } else
        for (const auto& item : devices_)
            if (item["is_system_default"].get<bool>()) {
                activeDevice_ = item["id"].get<std::string>();
                break;
            }
    maChecked(ma_device_init(&context_, &config, &device_));
    deviceReady_ = true;
    const auto result = ma_device_start(&device_);
    if (result != MA_SUCCESS) {
        ma_device_uninit(&device_);
        deviceReady_ = false;
        maChecked(result);
    }
    unavailable_.store(false);
    outputErrorReported_ = false;
}
void Player::stopDecoder() {
    playing_.store(false);
    // With playing_ cleared and no callback in flight, the callback leaves the SPSC buffers
    // alone, so they can be reset without stopping the device.
    waitForCallback();
    stopReader();
    decoder_.reset();
    ma_pcm_rb_reset(&active_.load()->ring);
    eof_.store(false);
    failed_.store(false);
    failure_.clear();
    // The device is stopped, so the producer side of the mono ring is idle.
    if (monoRingReady_)
        ma_pcm_rb_reset(&monoRing_);
    pulse_.reset();
}
void Player::startDecoder(double position) {
    auto prepared = position == 0 ? prepared_.take(inputPath_) : nullptr;
    preparedPcm_.clear();
    if (prepared) {
        decoder_ = std::move(prepared->decoder);
        preparedPcm_ = std::move(prepared->pcm);
    } else
        decoder_ = std::make_unique<AudioDecoder>(inputPath_);
    createDevice();
    if (!ma_device_is_started(&device_))
        maChecked(ma_device_start(&device_));
    seekDecoder(position);
}
void Player::stopReader() {
    if (reader_.joinable()) {
        reader_.request_stop();
        decoder_->interrupt(true);
        reader_.join();
        decoder_->interrupt(false);
    }
}
void Player::waitForCallback() const {
    const auto epoch = callbackEpoch_.load();
    if (epoch % 2 != 0) {
        while (callbackEpoch_.load() == epoch)
            std::this_thread::yield();
    }
}
void Player::seekDecoder(double position) {
    const bool alreadyReading = reader_.joinable();
    stopReader();
    eof_.store(false);
    failed_.store(false);
    failure_.clear();
    auto& next = active_.load() == &buffers_[0] ? buffers_[1] : buffers_[0];
    ma_pcm_rb_reset(&next.ring);
    next.frames.store(0);
    try {
        if (alreadyReading || position > 0)
            decoder_->seek(position);
        reader_ =
            std::jthread([this, &next, initial = std::move(preparedPcm_)](std::stop_token stop) {
                // Locking before notifying keeps a waiter from missing progress between its check
                // and its wait.
                const auto signal = [this] {
                    {
                        const std::lock_guard lock(progressMutex_);
                    }
                    progress_.notify_all();
                };
                try {
                    bool first = true;
                    while (!stop.stop_requested()) {
                        auto samples = first && !initial.empty() ? std::span<const float>(initial)
                                                                 : decoder_->read();
                        first = false;
                        if (samples.empty()) {
                            eof_.store(true);
                            signal();
                            return;
                        }
                        while (!samples.empty() && !stop.stop_requested()) {
                            ma_uint32 count = static_cast<ma_uint32>(samples.size() / channels);
                            void* destination = nullptr;
                            maChecked(ma_pcm_rb_acquire_write(&next.ring, &count, &destination));
                            if (count == 0) {
                                // The callback frees space without signalling, so poll; a stop
                                // request still wakes this wait at once.
                                std::unique_lock lock(progressMutex_);
                                progress_.wait_for(lock, stop, std::chrono::milliseconds(5),
                                                   [] { return false; });
                                continue;
                            }
                            const auto copied = static_cast<std::size_t>(count) * channels;
                            std::memcpy(destination, samples.data(), copied * sizeof(float));
                            maChecked(ma_pcm_rb_commit_write(&next.ring, count));
                            samples = samples.subspan(copied);
                            signal();
                        }
                    }
                } catch (const std::exception& error) {
                    if (!stop.stop_requested()) {
                        failure_ = error.what();
                        failed_.store(true);
                        signal();
                    }
                }
            });
        // Keep serving old PCM until at least one output period of the target is ready.
        std::unique_lock lock(progressMutex_);
        if (!progress_.wait_for(lock, std::chrono::seconds(10), [&] {
                return ma_pcm_rb_available_read(&next.ring) >=
                           device_.playback.internalPeriodSizeInFrames ||
                       eof_.load() || failed_.load();
            }))
            throw Error("DECODE", "Timed out waiting for decoded audio");
        lock.unlock();
        if (failed_.load())
            throw Error("DECODE", failure_);
    } catch (...) {
        stopDecoder();
        state_ = "paused";
        throw;
    }
    start_ = position;
    active_.store(&next);
    // A callback that borrowed the old buffer must finish before the next seek reuses it.
    waitForCallback();
    ma_pcm_rb_seek_read(&monoRing_, ma_pcm_rb_available_read(&monoRing_));
    pulse_.reset();
}
Json Player::snapshot() {
    return Json{{"session_id", session_},
                {"status", state_},
                {"path", path_.empty() ? Json{} : Json(path_)},
                {"position", position()},
                {"duration", duration_ > 0 ? Json(duration_) : Json{}},
                {"quality", quality_.empty() ? Json{} : Json(quality_)},
                {"volume", volume_.load()},
                {"buffering", playing_.load() && !eof_.load() &&
                                  ma_pcm_rb_available_read(&active_.load()->ring) == 0},
                {"output_unavailable", unavailable_.load()}};
}
double Player::position() const {
    return start_ + static_cast<double>(active_.load()->frames.load()) / rate;
}
std::int64_t Player::listenedMs() const {
    return static_cast<std::int64_t>(listened_.load() * 1000 / rate);
}
std::optional<Player::Outcome> Player::tick() {
    std::optional<Outcome> outcome;
    if (systemMedia_) {
        try {
            systemMedia_->update(snapshot());
        } catch (const std::exception& error) {
            emit_("smtc:error", {{"message", error.what()}});
            systemMedia_.reset();
        }
    }
    if (failed_.load(std::memory_order_acquire)) {
        playing_.store(false);
        state_ = "paused";
        emit_("audio:playback-error", {{"session_id", session_}, {"message", failure_}});
        outcome = Outcome{"error", failure_};
        stopDecoder();
    }
    if (unavailable_.load() && !outputErrorReported_) {
        outputErrorReported_ = true;
        playing_.store(false);
        state_ = "paused";
        emit_("audio:output-error", {{"session_id", session_},
                                     {"message", "Audio output was interrupted"},
                                     {"unavailable", true}});
        emit_("audio:state-changed", snapshot());
    }
    if (playing_.load() && eof_.load(std::memory_order_acquire) &&
        ma_pcm_rb_available_read(&active_.load()->ring) == 0) {
        playing_.store(false);
        state_ = "ended";
        emit_("audio:state-changed", snapshot());
        emit_("audio:ended", session_);
        outcome = Outcome{"completed", {}};
    }
    if (reactive_.load()) {
        pulseReports_.clear();
        while (true) {
            ma_uint32 available = ma_pcm_rb_available_read(&monoRing_);
            void* source = nullptr;
            if (available == 0 ||
                ma_pcm_rb_acquire_read(&monoRing_, &available, &source) != MA_SUCCESS ||
                available == 0)
                break;
            pulse_.push({static_cast<const float*>(source), available}, pulseReports_);
            if (ma_pcm_rb_commit_read(&monoRing_, available) != MA_SUCCESS)
                break;
        }
        if (!pulseReports_.empty()) {
            const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
                                 std::chrono::system_clock::now().time_since_epoch())
                                 .count();
            emit_("audio:pulse",
                  {{"generation", session_}, {"reports", pulseReports_}, {"sent_at_ms", now}});
        }
    }
    return outcome;
}
Json Player::dispatch(std::string_view method, const Json& args, std::uint64_t loadSession) {
    if (method == "audio.prepare") {
        const auto input = args.at("path").get<std::string>();
        if (input.empty()) {
            prepared_.cancel();
            return false;
        }
        if (loopbackStream(input))
            return prepared_.prepare(input);
        const auto file = fs::weakly_canonical(path(input));
        localFile(file);
        return prepared_.prepare(utf8(file));
    }
    if (method == "audio.snapshot")
        return snapshot();
    if (method == "audio.outputs")
        return outputs();
    if (method == "audio.output")
        return Json{{"preference", preference_ ? Json(*preference_) : Json{}},
                    {"active_device", activeDevice_ ? Json(*activeDevice_) : Json{}}};
    if (method == "audio.setOutput") {
        const auto requested = args.at("device").is_null()
                                   ? std::nullopt
                                   : std::optional(args.at("device").get<std::string>());
        outputs();
        if (requested && std::ranges::none_of(devices_, [&](const Json& item) {
                return item.at("id") == *requested;
            }))
            throw Error("OUTPUT_UNAVAILABLE", "Selected audio output is unavailable");
        const auto previous = preference_;
        const auto current = snapshot();
        const bool resume = playing_.load();
        stopDecoder();
        if (deviceReady_) {
            ma_device_uninit(&device_);
            deviceReady_ = false;
        }
        preference_ = requested;
        try {
            createDevice();
        } catch (...) {
            preference_ = previous;
            state_ = "paused";
            unavailable_.store(true);
            throw;
        }
        if (!path_.empty()) {
            startDecoder(current.at("position"));
            playing_.store(resume);
        }
        emit_("audio:output-changed", activeDevice_ ? Json(*activeDevice_) : Json{});
        return nullptr;
    }
    if (method == "audio.setReactive") {
        const bool enabled = args.at("enabled");
        if (enabled && !reactive_.load()) {
            // Discard audio left from an earlier reactive period; only the consumer moves the
            // read pointer, so this is safe while the callback runs.
            ma_pcm_rb_seek_read(&monoRing_, ma_pcm_rb_available_read(&monoRing_));
            pulse_.reset();
        }
        reactive_.store(enabled);
        return nullptr;
    }
    if (method == "audio.setVolume") {
        const auto volume = args.at("volume").get<float>();
        if (!std::isfinite(volume) || volume < 0 || volume > 1)
            throw Error("INVALID_INPUT", "Volume must be between zero and one");
        volume_.store(volume);
        emit_("audio:state-changed", snapshot());
        return nullptr;
    }
    if (method == "audio.stop") {
        prepared_.cancel();
        stopDecoder();
        // Release the output while nothing is loaded; the next load starts it again.
        if (deviceReady_)
            ma_device_stop(&device_);
        path_.clear();
        inputPath_.clear();
        quality_.clear();
        duration_ = 0;
        start_ = 0;
        active_.load()->frames.store(0);
        state_ = "idle";
        emit_("audio:state-changed", snapshot());
        return snapshot();
    }
    if (method == "audio.load" || method == "audio.play") {
        const auto requested = args.at("path").get<std::string>();
        auto input = requested;
        if (!loopbackStream(requested)) {
            const auto file = fs::weakly_canonical(path(requested));
            localFile(file);
            input = utf8(file);
        }
        stopDecoder();
        // Reloading the same session (quality switch) continues the same listen.
        if (loadSession != session_)
            listened_.store(0);
        session_ = loadSession;
        inputPath_ = input;
        path_ = args.value("identity", inputPath_);
        quality_ = args.value("quality", "");
        duration_ = args.value("duration", 0.0);
        state_ = "paused";
        if (systemMedia_ && args.contains("metadata")) {
            try {
                systemMedia_->metadata(args.at("metadata"));
            } catch (const std::exception& error) {
                emit_("smtc:error", {{"message", error.what()}});
            }
        }
        startDecoder(args.value("position", 0.0));
        if (ma_pcm_rb_available_read(&active_.load()->ring) == 0) {
            stopDecoder();
            throw Error("DECODE", "Audio decoder produced no samples");
        }
        playing_.store(method == "audio.play");
        state_ = method == "audio.play" ? "playing" : "paused";
        emit_("audio:state-changed", snapshot());
        return snapshot();
    }
    if (path_.empty())
        throw Error("NOT_FOUND", "No local audio is loaded");
    // Session-level controls name the session they target; a stale one must not touch newer audio.
    if (args.contains("session") && args.at("session").get<std::uint64_t>() != session_)
        throw Error("STALE_SESSION", "Playback session has changed");
    if (method == "audio.metadata") {
        if (!args.contains("session"))
            throw Error("INVALID_INPUT", "Metadata update requires a playback session");
        if (systemMedia_) {
            try {
                systemMedia_->metadata(args.at("metadata"));
            } catch (const std::exception& error) {
                emit_("smtc:error", {{"message", error.what()}});
            }
        }
        return nullptr;
    }
    if (method == "audio.pause") {
        playing_.store(false);
        state_ = "paused";
    } else if (method == "audio.resume") {
        if (!decoder_)
            startDecoder(position());
        else if (state_ == "ended")
            seekDecoder(0);
        playing_.store(true);
        state_ = "playing";
    } else if (method == "audio.seek") {
        const auto position = args.at("position").get<double>();
        if (!std::isfinite(position) || position < 0)
            throw Error("INVALID_INPUT", "Seek position must be nonnegative");
        const bool resume = playing_.load();
        const auto target = duration_ > 0 ? std::min(position, duration_) : position;
        if (decoder_)
            seekDecoder(target);
        else
            startDecoder(target);
        state_ = resume ? "playing" : "paused";
        emit_("audio:state-changed", snapshot());
        return snapshot().at("position");
    } else
        throw Error("UNSUPPORTED", "Unknown local audio operation");
    emit_("audio:state-changed", snapshot());
    return snapshot();
}
} // namespace cerise
