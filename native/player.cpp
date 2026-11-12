#include "player.hpp"
#include "audio_timing.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <format>
#include <utility>
namespace cerise {
namespace {
constexpr ma_uint32 channels = AudioDecoder::channels;
std::int64_t steadyMilliseconds() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
        .count();
}
void maChecked(ma_result result) {
    if (result != MA_SUCCESS)
        throw Error("OUTPUT_UNAVAILABLE", ma_result_description(result));
}
} // namespace
Player::Player(Emit emit, bool nullOutput)
    : emit_(std::move(emit)), nullOutput_(nullOutput), pulse_(static_cast<int>(rate_)) {
    const ma_backend backend = ma_backend_null;
    maChecked(ma_context_init(nullOutput_ ? &backend : nullptr, nullOutput_ ? 1U : 0U, nullptr,
                              &context_));
    contextReady_ = true;
    const auto monoResult =
        ma_pcm_rb_init(ma_format_f32, 1, rate_ / 2, nullptr, nullptr, &monoRing_);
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
    playing_.store(false);
    waitForCallback();
    if (next_)
        stopDeck(*next_);
    stopDeck(*current_);
    if (retiring_)
        stopDeck(*retiring_);
    if (deviceReady_)
        ma_device_uninit(&device_);
    if (monoRingReady_)
        ma_pcm_rb_uninit(&monoRing_);
    if (captureReady_)
        ma_pcm_rb_uninit(&captureRing_);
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
    auto* deck = player.fading_.load();
    if (!deck)
        deck = player.audible_.load();
    ma_uint32 copied = 0;
    const bool reactive = player.reactive_.load(std::memory_order_relaxed);
    while (copied < frameCount) {
        if (player.muted_.load() && player.rampSilent_.load())
            break;
        auto& buffer = *deck->active_.load();
        const bool fading = player.fading_.load() == deck;
        auto* following = fading ? player.audible_.load() : player.queued_.load();
        const auto buffered = buffer.ring.available();
        const auto end = deck->endFrame.load();
        const auto head = buffer.sourceStart + buffer.frames.load();
        const auto remaining = end > head ? end - head : 0;
        const auto requested = player.transitionFrames_.load();
        auto fade = std::min<std::uint64_t>(requested, end / 2);
        if (following) {
            const auto nextEnd = following->endFrame.load();
            if (nextEnd)
                fade = std::min(fade, nextEnd / 2);
        }
        const auto seekFrame = deck->crossfadeSeekFrame.load();
        const bool skippedTransition = seekFrame && end && seekFrame >= end - fade;
        if (!fading && !skippedTransition && following && fade && end && !deck->failed_.load() &&
            !following->failed_.load()) {
            const auto ready = following->active_.load()->ring.available();
            // Commit only to an overlap already held as PCM. Late/slow sources get a
            // shorter transition as the outgoing track approaches EOF, or stay gapless.
            const auto preroll = remaining;
            if (!deck->fadeTotal && remaining && remaining <= fade && ready >= preroll &&
                buffered) {
                deck->fadeTotal = static_cast<ma_uint32>(remaining);
                deck->fadeRequested = requested;
                player.queued_.store(nullptr);
                player.fading_.store(deck);
                player.audible_.store(following);
            }
        }
        ma_uint32 available = frameCount - copied;
        if (player.muted_.load())
            available = std::min(
                available, static_cast<ma_uint32>(std::ceil(player.gateGain_ / player.rampStep_)));
        if (following && !deck->fadeTotal && end && fade && remaining > fade)
            available = std::min(available, static_cast<ma_uint32>(remaining - fade));
        const bool mixing = following && deck->fadeTotal;
        if (mixing)
            available = std::min(available, deck->fadeTotal - deck->fadeDone);
        ma_uint32 oldCount = available, newCount = mixing ? available : 0;
        void* source = nullptr;
        void* nextSource = nullptr;
        buffer.ring.acquireRead(&oldCount, &source);
        if (mixing)
            following->active_.load()->ring.acquireRead(&newCount, &nextSource);
        if (!oldCount && (deck->eof_.load() || deck->failed_.load())) {
            // EOF is authoritative: a short/truncated source must never hold a transition open.
            if (buffer.ring.available())
                continue;
            if (mixing) {
                following->recoveryGain = deck->fadeInGain;
                player.fading_.store(nullptr);
            } else if (deck->failed_.load()) {
                // A failed deck stays current so tick() reports the error instead of skipping.
                break;
            } else
                following = player.queued_.exchange(nullptr);
            if (!following)
                break;
            deck = following;
            player.audible_.store(deck);
            continue;
        }
        if (!oldCount && !newCount)
            break;
        available =
            oldCount && newCount ? std::min(oldCount, newCount) : std::max(oldCount, newCount);
        const auto* input = static_cast<const float*>(source);
        const auto* nextInput = static_cast<const float*>(nextSource);
        // Pre-volume mono for the pulse analysis; frames that do not fit are dropped.
        ma_uint32 monoCount = reactive ? available : 0;
        void* monoTarget = nullptr;
        if (monoCount &&
            ma_pcm_rb_acquire_write(&player.monoRing_, &monoCount, &monoTarget) != MA_SUCCESS)
            monoCount = 0;
        auto* mono = static_cast<float*>(monoTarget);
        const auto approach = [&player](float value, float target) {
            return value + std::clamp(target - value, -player.rampStep_, player.rampStep_);
        };
        for (ma_uint32 i = 0; i < available; ++i) {
            float outgoing = 1, incoming = 0;
            if (mixing) {
                const double angle = 1.5707963267948966 * (deck->fadeDone + (newCount ? i : 0)) /
                                     std::max(1U, deck->fadeTotal - 1);
                const float outTarget = !oldCount   ? 0
                                        : !newCount ? 1
                                                    : static_cast<float>(std::cos(angle));
                const float inTarget = !newCount   ? 0
                                       : !oldCount ? 1
                                                   : static_cast<float>(std::sin(angle));
                deck->fadeOutGain = approach(deck->fadeOutGain, outTarget);
                deck->fadeInGain = approach(deck->fadeInGain, inTarget);
                outgoing = deck->fadeOutGain;
                incoming = deck->fadeInGain;
            } else {
                deck->recoveryGain = approach(deck->recoveryGain, 1);
                outgoing = deck->recoveryGain;
            }
            const auto left = (oldCount ? input[i * channels] * outgoing : 0) +
                              (newCount ? nextInput[i * channels] * incoming : 0);
            const auto right = (oldCount ? input[i * channels + 1] * outgoing : 0) +
                               (newCount ? nextInput[i * channels + 1] * incoming : 0);
            if (i < monoCount)
                mono[i] = (left + right) * 0.5F;
            const auto tag =
                newCount ? OutputTag{following, following->active_.load(),
                                     oldCount ? deck : nullptr, oldCount ? &buffer : nullptr}
                         : OutputTag{deck, &buffer};
            player.outputFrame(samples + (copied + i) * channels, left, right, tag);
        }
        if (monoCount)
            ma_pcm_rb_commit_write(&player.monoRing_, monoCount);
        if (oldCount) {
            buffer.ring.commitRead(available);
            buffer.frames.fetch_add(available, std::memory_order_relaxed);
        }
        if (newCount) {
            following->active_.load()->ring.commitRead(available);
            following->active_.load()->frames.fetch_add(available);
        }
        copied += available;
        // Hold the envelope while the incoming track buffers; never mute the available track.
        if (mixing && newCount) {
            deck->fadeDone += available;
            if (deck->fadeDone == deck->fadeTotal) {
                following->recoveryGain = deck->fadeInGain;
                player.fading_.store(nullptr);
                deck = following;
            }
        }
    }
    for (ma_uint32 i = copied;
         i < frameCount && !(player.muted_.load() && player.rampSilent_.load()); ++i)
        player.outputFrame(samples + i * channels, 0, 0);
    if (player.captureReady_) {
        ma_uint32 offset = 0;
        while (offset < frameCount) {
            ma_uint32 count = frameCount - offset;
            void* target = nullptr;
            if (ma_pcm_rb_acquire_write(&player.captureRing_, &count, &target) != MA_SUCCESS ||
                count == 0)
                break;
            std::memcpy(target, samples + offset * channels,
                        static_cast<std::size_t>(count) * channels * sizeof(float));
            ma_pcm_rb_commit_write(&player.captureRing_, count);
            offset += count;
        }
    }
}
void Player::setCrossfade(double seconds) {
    if (!std::isfinite(seconds) || seconds < 0 || seconds > 12)
        throw Error("INVALID_INPUT", "Crossfade must be between 0 and 12 seconds");
    crossfadeSeconds_ = seconds;
    transitionFrames_.store(static_cast<ma_uint32>(seconds * rate_));
    const auto budget = static_cast<ma_uint32>(std::max(2.0, seconds + 1) * rate_);
    for (auto* deck : {current_.get(), next_.get()})
        if (deck)
            for (auto& buffer : deck->buffers_)
                buffer.ring.setBudget(budget);
}
void Player::resetOutput() {
    limiter_.reset([](OutputTag tag) {
        tag.current->pendingFrames.fetch_sub(1);
        if (tag.tail)
            tag.tail->pendingFrames.fetch_sub(1);
    });
}
void Player::outputFrame(float* output, float left, float right, OutputTag tag) noexcept {
    volumeGain_ +=
        std::clamp(volume_.load(std::memory_order_relaxed) - volumeGain_, -rampStep_, rampStep_);
    if (tag.current)
        tag.current->pendingFrames.fetch_add(1);
    if (tag.tail)
        tag.tail->pendingFrames.fetch_add(1);
    const auto frame = limiter_.process({left * volumeGain_, right * volumeGain_, tag});
    const bool muted = muted_.load();
    if (muted || frame.tag.current)
        gateGain_ =
            muted ? std::max(0.0F, gateGain_ - rampStep_) : std::min(1.0F, gateGain_ + rampStep_);
    output[0] = frame.left * gateGain_;
    output[1] = frame.right * gateGain_;
    rampSilent_.store(gateGain_ == 0);
    const auto account = [](Deck* deck, Buffer* buffer) {
        if (!deck)
            return;
        deck->listened_.fetch_add(1);
        buffer->outputFrames.fetch_add(1);
        deck->pendingFrames.fetch_sub(1);
    };
    account(frame.tag.current, frame.tag.currentBuffer);
    account(frame.tag.tail, frame.tag.tailBuffer);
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
bool Player::rerouteTimedOut() const { return steadyMilliseconds() - reroutedAt_.load() >= 1000; }
ma_result Player::synchronizeDiscardedDevice(bool start) noexcept {
    // These calls synchronize miniaudio's locks. A removed device may reject either
    // operation; that must never prevent its release and a fresh open attempt.
    const auto report = [](const char* operation, ma_result result) noexcept {
        if (result == MA_SUCCESS)
            return;
        std::fputs("[audio-output] ", stderr);
        std::fputs(operation, stderr);
        std::fputs(" before release: ", stderr);
        std::fputs(ma_result_description(result), stderr);
        std::fputc('\n', stderr);
    };
    if (start)
        report("start",
               nullOutput_ && nullOutputFailRelease_ ? MA_ERROR : ma_device_start(&device_));
    const auto result = nullOutput_ && nullOutputFailRelease_ ? MA_ERROR : ma_device_stop(&device_);
    report("stop", result);
    return result;
}
void Player::discardDevice() noexcept {
    if (!deviceReady_)
        return;
    synchronizeDiscardedDevice(deviceStale_ || rerouted_.load());
    ma_device_uninit(&device_);
    deviceReady_ = false;
    deviceStale_ = false;
}
bool Player::outputFormatChanged() {
    if (nullOutput_)
        return std::exchange(nullOutputFormatChanged_, false);
    if (context_.backend != ma_backend_wasapi)
        return false;
    // WASAPI's property-change notification is ignored by miniaudio. Query the live
    // shared mix format, rather than the format cached in the existing device.
    ma_device_info info{};
    if (ma_context_get_device_info(&context_, ma_device_type_playback, device_.playback.pID,
                                   &info) != MA_SUCCESS)
        return true; // A fresh open reports the actual output error to the caller.
    for (ma_uint32 i = 0; i < info.nativeDataFormatCount; ++i)
        if (!(info.nativeDataFormats[i].flags & MA_DATA_FORMAT_FLAG_EXCLUSIVE_MODE))
            return info.nativeDataFormats[i].sampleRate != rate_;
    return false;
}
void Player::createDevice(bool start) {
    if (deviceReady_)
        return;
    outputs();
    auto config = ma_device_config_init(ma_device_type_playback);
    config.playback.format = ma_format_f32;
    config.playback.channels = channels;
    config.sampleRate = nullOutput_ ? nullOutputRate_ : 0;
    config.wasapi.noAutoConvertSRC = MA_TRUE;
    config.wasapi.noAutoStreamRouting = !start;
    config.dataCallback = callback;
    config.pUserData = this;
    config.notificationCallback = [](const ma_device_notification* notification) noexcept {
        if (notification->type == ma_device_notification_type_rerouted) {
            auto& player = *static_cast<Player*>(notification->pDevice->pUserData);
            player.reroutedAt_.store(steadyMilliseconds());
            player.reroutedRate_.store(notification->pDevice->playback.internalSampleRate);
            player.rerouted_.store(true);
        }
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
    if (nullOutput_ && nullOutputFailOpen_)
        throw Error("OUTPUT_UNAVAILABLE", "Test output cannot be opened");
    maChecked(ma_device_init(&context_, &config, &device_));
    deviceReady_ = true;
    deviceStale_ = false;
    try {
        const auto previousRate = rate_;
        current_->start_ = position();
        rate_ = device_.sampleRate;
        prepared_.cancel();
        current_->listened_.store(current_->listened_.load() * rate_ / previousRate);
        current_->crossfadeSeekFrame.store(current_->crossfadeSeekFrame.load() * rate_ /
                                           previousRate);
        for (auto& buffer : current_->buffers_) {
            buffer.ring.setSampleRate(rate_);
            buffer.frames.store(0);
            buffer.outputFrames.store(0);
        }
        setCrossfade(crossfadeSeconds_);
        rampStep_ = audioRampStep(rate_);
        limiter_.setSampleRate(rate_);
        pulse_ = PulseAnalysis(static_cast<int>(rate_));
        if (monoRingReady_) {
            ma_pcm_rb_uninit(&monoRing_);
            monoRingReady_ = false;
        }
        maChecked(ma_pcm_rb_init(ma_format_f32, 1, rate_ / 2, nullptr, nullptr, &monoRing_));
        monoRingReady_ = true;
    } catch (...) {
        ma_device_uninit(&device_);
        deviceReady_ = false;
        throw;
    }
    const auto result = start ? ma_device_start(&device_) : MA_SUCCESS;
    if (result != MA_SUCCESS) {
        ma_device_uninit(&device_);
        deviceReady_ = false;
        maChecked(result);
    }
    lastOutputCheck_ = steadyMilliseconds();
    lastOutputEpoch_ = callbackEpoch_.load();
    unavailable_.store(false);
    outputErrorReported_ = false;
}
void Player::stopDeck(Deck& deck) {
    stopReader(deck);
    deck.decoder_.reset();
}
void Player::cancelNext() {
    queued_.store(nullptr);
    waitForCallback();
    current_->fadeTotal = current_->fadeDone = 0;
    // An already audible deck must be adopted before it can be retired.
    if (next_ && audible_.load() != next_.get()) {
        emit_("audio:next-cleared", {{"token", next_->args.at("token")}});
        stopDeck(*next_);
        next_.reset();
    }
}
void Player::stopDecoder(std::string_view tailReason, bool clearNext) {
    fadeOut();
    playing_.store(false);
    endTransition(tailReason);
    // With playing_ cleared and no callback in flight, the callback leaves the SPSC buffers
    // alone, so they can be reset without stopping the device.
    waitForCallback();
    resetOutput();
    if (clearNext)
        cancelNext();
    stopDeck(*current_);
    current_->active_.load()->ring.reset();
    current_->eof_.store(false);
    current_->failed_.store(false);
    current_->failure_.clear();
    // The device is stopped, so the producer side of the mono ring is idle.
    if (monoRingReady_)
        ma_pcm_rb_reset(&monoRing_);
    pulse_.reset();
}
void Player::startDecoder(double position) {
    // Callers have stopped decoding before replacing any stale output and PCM state.
    if (deviceReady_ && deviceStale_)
        discardDevice();
    createDevice();
    if (!ma_device_is_started(&device_)) {
        const auto result = nullOutput_ && std::exchange(nullOutputFailRestart_, false)
                                ? MA_ERROR
                                : ma_device_start(&device_);
        if (result != MA_SUCCESS) {
            // A stopped WASAPI client may have been invalidated even if its sample rate
            // is unchanged (for example, switching 16/24-bit output in Windows Settings).
            discardDevice();
            createDevice();
        }
    }
    auto prepared = position == 0 ? prepared_.take(inputPath_) : nullptr;
    current_->preparedPcm_.clear();
    if (prepared) {
        current_->decoder_ = std::move(prepared->decoder);
        current_->preparedPcm_ = std::move(prepared->pcm);
    } else
        current_->decoder_ = std::make_unique<AudioDecoder>(inputPath_, static_cast<int>(rate_));
    seekDecoder(position, *current_);
}
void Player::stopReader(Deck& deck) {
    if (deck.reader_.joinable()) {
        deck.reader_.request_stop();
        deck.decoder_->interrupt(true);
        deck.reader_.join();
        deck.decoder_->interrupt(false);
    }
}
void Player::waitForCallback() const {
    const auto epoch = callbackEpoch_.load();
    if (epoch % 2 != 0) {
        while (callbackEpoch_.load() == epoch)
            std::this_thread::yield();
    }
}
void Player::fadeOut() {
    muted_.store(true);
    // Only the callback owns the envelope. Wait through its 10 ms ramp before
    // discarding PCM, rather than cutting the waveform at the command boundary.
    waitForAudioProgress([&] {
        return playing_.load() && deviceReady_ && ma_device_is_started(&device_) &&
               !unavailable_.load() && !rampSilent_.load();
    });
    // A stalled backend cannot complete a ramp. The caller can still pause/stop
    // normally; buffer destruction continues to require callback quiescence.
    if (!playing_.load()) {
        waitForCallback();
        gateGain_ = 0;
        rampSilent_.store(true);
    }
}
void Player::seekDecoder(double position, Deck& deck) {
    const bool alreadyReading = deck.reader_.joinable();
    stopReader(deck);
    deck.eof_.store(false);
    deck.failed_.store(false);
    deck.failure_.clear();
    auto& next = deck.active_.load() == &deck.buffers_[0] ? deck.buffers_[1] : deck.buffers_[0];
    const bool current = &deck == current_.get();
    const bool resume = current ? playing_.exchange(false) : false;
    if (current) {
        waitForCallback();
        resetOutput();
    }
    next.ring.reset();
    next.frames.store(0);
    next.outputFrames.store(0);
    if (current)
        playing_.store(resume);
    try {
        if (alreadyReading || position > 0)
            deck.decoder_->seek(position);
        next.sourceStart = static_cast<std::uint64_t>(std::llround(position * rate_));
        deck.endFrame.store(deck.decoder_->endFrame().value_or(0));
        deck.reader_ = std::jthread(
            [&deck, &next, initial = std::move(deck.preparedPcm_)](std::stop_token stop) {
                // Locking before notifying keeps a waiter from missing progress between its check
                // and its wait.
                const auto signal = [&deck] {
                    {
                        const std::lock_guard lock(deck.progressMutex_);
                    }
                    deck.progress_.notify_all();
                };
                try {
                    bool first = true;
                    std::uint64_t written = next.sourceStart;
                    while (!stop.stop_requested()) {
                        auto samples = first && !initial.empty() ? std::span<const float>(initial)
                                                                 : deck.decoder_->read();
                        first = false;
                        if (samples.empty()) {
                            deck.endFrame.store(written);
                            deck.eof_.store(true);
                            signal();
                            return;
                        }
                        while (!samples.empty() && !stop.stop_requested()) {
                            ma_uint32 count = static_cast<ma_uint32>(samples.size() / channels);
                            void* destination = nullptr;
                            maChecked(next.ring.acquireWrite(&count, &destination));
                            if (count == 0) {
                                // The callback frees space without signalling, so poll; a stop
                                // request still wakes this wait at once.
                                std::unique_lock lock(deck.progressMutex_);
                                deck.progress_.wait_for(lock, stop, std::chrono::milliseconds(5),
                                                        [] { return false; });
                                continue;
                            }
                            const auto copied = static_cast<std::size_t>(count) * channels;
                            std::memcpy(destination, samples.data(), copied * sizeof(float));
                            maChecked(next.ring.commitWrite(count));
                            written += count;
                            samples = samples.subspan(copied);
                            signal();
                        }
                    }
                } catch (const std::exception& error) {
                    if (!stop.stop_requested()) {
                        deck.failure_ = error.what();
                        deck.failed_.store(true);
                        signal();
                    }
                }
            });
        // Keep serving old PCM until at least one output period of the target is ready.
        std::unique_lock lock(deck.progressMutex_);
        if (!deck.progress_.wait_for(lock, std::chrono::seconds(10), [&] {
                return next.ring.available() >= device_.playback.internalPeriodSizeInFrames ||
                       deck.eof_.load() || deck.failed_.load();
            }))
            throw Error("DECODE", "Timed out waiting for decoded audio");
        lock.unlock();
        if (deck.failed_.load())
            throw Error("DECODE", deck.failure_);
    } catch (...) {
        if (&deck != current_.get())
            stopDeck(deck);
        throw;
    }
    deck.fadeTotal = deck.fadeDone = 0;
    deck.fadeOutGain = deck.recoveryGain = 1;
    deck.fadeInGain = 0;
    const bool restore = current ? playing_.exchange(false) : false;
    if (current) {
        waitForCallback();
        resetOutput();
    }
    deck.sampleRate = rate_;
    deck.start_ = position;
    if (position == 0)
        deck.crossfadeSeekFrame.store(next.sourceStart);
    deck.active_.store(&next);
    if (current)
        playing_.store(restore);
    // A callback that borrowed the old buffer must finish before the next seek reuses it.
    waitForCallback();
    if (&deck != current_.get())
        return;
    ma_pcm_rb_seek_read(&monoRing_, ma_pcm_rb_available_read(&monoRing_));
    pulse_.reset();
}
std::optional<Json> Player::retiredSnapshot() const {
    if (!retiring_)
        return std::nullopt;
    const bool done = fading_.load() != retiring_.get() && retiring_->pendingFrames.load() == 0;

    return Json{
        {"done", done},
        {"position_ms", static_cast<std::int64_t>(
                            (retiring_->start_ +
                             static_cast<double>(retiring_->active_.load()->outputFrames.load()) /
                                 retiring_->sampleRate) *
                            1000)},
        {"listened_ms",
         static_cast<std::int64_t>(retiring_->listened_.load() * 1000 / retiring_->sampleRate)},
        {"reason", retiredReason_}};
}
void Player::releaseRetired() {
    waitForCallback();
    if (fading_.load() == retiring_.get() || retiring_->pendingFrames.load()) {
        // Early release: the callback and the limiter's delay line must stop referencing it.
        const bool resume = playing_.exchange(false);
        waitForCallback();
        if (fading_.load() == retiring_.get())
            fading_.store(nullptr);
        resetOutput();
        playing_.store(resume);
    }
    stopDeck(*retiring_);
    retiring_.reset();
    // The outgoing source (e.g. an online loopback stream) may be closed only from here on.
    emit_("audio:retired", Json::object());
}
void Player::drainRetired() {
    // A second advance can overtake the last 5 ms of an older tail. Let those
    // tagged output frames drain; resetting the limiter would also discard new audio.
    waitForAudioProgress([&] {
        return retiring_ && retiring_->pendingFrames.load() && playing_.load() &&
               !unavailable_.load() && ma_device_is_started(&device_);
    });
    // On timeout releaseRetired() safely clears delayed tags before freeing the deck.
}
Json Player::advance(std::uint64_t session) {
    const auto previous = session_;
    waitForCallback();
    retiredReason_ = "completed";
    // Always hand the outgoing deck to the same retirement path, even if its delay drained.
    retiring_ = std::move(current_);
    current_ = std::move(next_);
    session_ = session;
    const auto& args = current_->args;
    inputPath_ = args.at("path");
    path_ = args.value("identity", inputPath_);
    duration_ = args.value("duration", 0.0);
    quality_ = args.value("quality", "");
    if (systemMedia_ && args.contains("metadata")) {
        try {
            systemMedia_->metadata(args.at("metadata"));
        } catch (const std::exception& error) {
            emit_("smtc:error", {{"message", error.what()}});
        }
    }
    auto result = snapshot();
    result["transition"] = {
        {"requested_seconds",
         retiring_ ? static_cast<double>(retiring_->fadeRequested) / retiring_->sampleRate : 0},
        {"seconds",
         retiring_ ? static_cast<double>(retiring_->fadeTotal) / retiring_->sampleRate : 0}};
    result["metadata"] = args.value("metadata", Json{});
    result["previous_session"] = previous;
    result["token"] = args.at("token");
    result["queue_index"] = args.value("queue_index", -1);
    emit_("audio:advanced", result);
    return args;
}
Json Player::snapshot() {
    return Json{{"session_id", session_},
                {"status", state_},
                {"path", path_.empty() ? Json{} : Json(path_)},
                {"position", position()},
                {"duration", duration_ > 0 ? Json(duration_) : Json{}},
                {"quality", quality_.empty() ? Json{} : Json(quality_)},
                {"volume", volume_.load()},
                {"buffering", playing_.load() && !current_->eof_.load() &&
                                  current_->active_.load()->ring.available() == 0},
                {"output_unavailable", unavailable_.load()}};
}
double Player::position() const {
    return current_->start_ +
           static_cast<double>(current_->active_.load()->outputFrames.load()) / rate_;
}
std::int64_t Player::listenedMs() const {
    return static_cast<std::int64_t>(current_->listened_.load() * 1000 / rate_);
}
std::optional<Player::Outcome> Player::tick() {
    std::optional<Outcome> outcome;
    const auto outputCheckTime = steadyMilliseconds();
    if (deviceReady_ && !path_.empty() && !rerouted_.load() &&
        (nullOutputFormatChanged_ ||
         (context_.backend == ma_backend_wasapi && outputCheckTime - lastOutputCheck_ >= 1000))) {
        const auto epoch = callbackEpoch_.load();
        const bool changed = outputFormatChanged();
        const bool stalled = context_.backend == ma_backend_wasapi && epoch == lastOutputEpoch_;
        lastOutputCheck_ = outputCheckTime;
        lastOutputEpoch_ = epoch;
        if (changed || stalled) {
            deviceStale_ = true;
            reroutedAt_.store(outputCheckTime - 1000);
            reroutedRate_.store(rate_);
            rerouted_.store(true);
        }
    }
    // WASAPI publishes rerouted before calling ma_device_start(). Do not tear down a
    // loaded output in that gap. If the restart fails, allow a fresh open after one second.
    if (rerouted_.load() &&
        (path_.empty() || (!deviceStale_ && ma_device_is_started(&device_)) || rerouteTimedOut())) {
        const bool rebuild = !path_.empty() && (deviceStale_ || reroutedRate_.load() != rate_ ||
                                                !ma_device_is_started(&device_));
        if (rebuild)
            holdNext();
        if (!rebuild || !advanced()) {
            try {
                if (rebuild) {
                    dispatch("audio.setOutput",
                             {{"device", preference_ ? Json(*preference_) : Json{}}}, 0);
                } else {
                    rerouted_.store(false);
                    if (path_.empty()) {
                        prepared_.cancel();
                        // A stopped route has no restart to wait for. Defer releasing this
                        // device until the next load can synchronize through start/stop.
                        deviceStale_ = true;
                        if (deviceReady_ && ma_device_is_started(&device_) &&
                            synchronizeDiscardedDevice(false) != MA_SUCCESS) {
                            ma_device_uninit(&device_);
                            deviceReady_ = false;
                            deviceStale_ = false;
                        }
                    }
                    // miniaudio already routed the stream. Retain decoded and queued audio.
                    if (!preference_) {
                        activeDevice_.reset();
                        const auto devices = outputs();
                        for (const auto& item : devices)
                            if (item["is_system_default"].get<bool>()) {
                                activeDevice_ = item["id"].get<std::string>();
                                break;
                            }
                    }
                    emit_("audio:output-changed", activeDevice_ ? Json(*activeDevice_) : Json{});
                }
            } catch (const std::exception& error) {
                rerouted_.store(false);
                playing_.store(false);
                state_ = "paused";
                unavailable_.store(true);
                emit_("audio:output-error",
                      {{"session_id", session_}, {"message", error.what()}, {"unavailable", true}});
                outputErrorReported_ = true;
                emit_("audio:state-changed", snapshot());
            }
        }
    }
    if (systemMedia_) {
        try {
            systemMedia_->update(snapshot());
        } catch (const std::exception& error) {
            emit_("smtc:error", {{"message", error.what()}});
            systemMedia_.reset();
        }
    }
    if (current_->failed_.load(std::memory_order_acquire)) {
        playing_.store(false);
        state_ = "paused";
        emit_("audio:playback-error", {{"session_id", session_}, {"message", current_->failure_}});
        outcome = Outcome{"error", current_->failure_};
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
    if (!next_ && playing_.load() && current_->eof_.load(std::memory_order_acquire) &&
        current_->active_.load()->ring.available() == 0 && limiter_.pending() == 0 &&
        current_->pendingFrames.load() == 0) {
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
    if (method == "audio.testOutput" && nullOutput_) {
        if (args.contains("sample_rate")) {
            const auto rate = args.at("sample_rate").get<ma_uint32>();
            if (rate != 44100 && rate != 48000 && rate != 96000 && rate != 192000)
                throw Error("INVALID_INPUT", "Unsupported test output rate");
            nullOutputRate_ = rate;
        }
        if (args.value("fail_restart", false))
            nullOutputFailRestart_ = true;
        if (args.value("format_changed", false))
            nullOutputFormatChanged_ = true;
        if (args.contains("fail_release"))
            nullOutputFailRelease_ = args.at("fail_release").get<bool>();
        if (args.contains("fail_open"))
            nullOutputFailOpen_ = args.at("fail_open").get<bool>();
        if (args.value("suspend_reroute", false))
            maChecked(ma_device_stop(&device_));
        if (args.value("resume_reroute", false))
            maChecked(ma_device_start(&device_));
        if (args.value("reroute", false)) {
            reroutedAt_.store(steadyMilliseconds());
            reroutedRate_.store(nullOutputRate_);
            rerouted_.store(true);
        }
        if (args.contains("prepare_path"))
            dispatch("audio.prepare", {{"path", args.at("prepare_path")}}, 0);
        return Json{{"sample_rate", rate_},
                    {"device_started", deviceReady_ && ma_device_is_started(&device_) != 0}};
    }
    if (method == "audio.captureStart" && nullOutput_) {
        if (!captureReady_) {
            maChecked(ma_pcm_rb_init(ma_format_f32, channels, rate_ * 10, nullptr, nullptr,
                                     &captureRing_));
            captureReady_ = true;
        }
        return true;
    }
    if (method == "audio.captureRead" && captureReady_) {
        std::vector<float> captured;
        while (true) {
            ma_uint32 count = ma_pcm_rb_available_read(&captureRing_);
            void* source = nullptr;
            if (count == 0 || ma_pcm_rb_acquire_read(&captureRing_, &count, &source) != MA_SUCCESS)
                break;
            const auto* samples = static_cast<const float*>(source);
            captured.insert(captured.end(), samples, samples + count * channels);
            ma_pcm_rb_commit_read(&captureRing_, count);
        }
        return captured;
    }
    if (method == "audio.confirmAdvance")
        return state_ != "idle" && args.at("session").get<std::uint64_t>() == session_ &&
               current_->args.contains("token") && current_->args.at("token") == args.at("token");
    if (method == "audio.setCrossfade") {
        setCrossfade(args.at("seconds").get<double>());
        return nullptr;
    }
    if (method == "audio.queueNext") {
        if (state_ == "ended" || args.at("session").get<std::uint64_t>() != session_)
            return false;
        if (next_ && next_->args.at("token") == args.at("token"))
            return true;
        cancelNext();
        const auto input = args.at("path").get<std::string>();
        if (input.empty())
            return true;
        auto ready = prepared_.take(input);
        if (!ready)
            return false;
        auto deck = std::make_unique<Deck>();
        for (auto& buffer : deck->buffers_) {
            buffer.ring.setSampleRate(rate_);
            buffer.ring.setBudget(std::max(rate_ * 2, transitionFrames_.load() + rate_));
        }
        deck->decoder_ = std::move(ready->decoder);
        deck->preparedPcm_ = std::move(ready->pcm);

        deck->args = args;
        seekDecoder(0, *deck);
        next_ = std::move(deck);

        return true;
    }
    if (method == "audio.prepare") {
        const auto input = args.at("path").get<std::string>();
        if (input.empty()) {
            prepared_.cancel();
            return false;
        }
        if (!deviceReady_)
            createDevice();
        if (loopbackStream(input))
            return prepared_.prepare(input, static_cast<int>(rate_));
        const auto file = fs::weakly_canonical(path(input));
        localFile(file);
        return prepared_.prepare(utf8(file), static_cast<int>(rate_));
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
        if (rerouted_.load() && !path_.empty() &&
            (deviceStale_ || !ma_device_is_started(&device_)) && !rerouteTimedOut())
            throw Error("OUTPUT_UNAVAILABLE", "Audio output is still rerouting");
        const auto previous = preference_;
        const auto previousActive = activeDevice_;
        const auto current = snapshot();
        const bool resume = playing_.load();
        stopDecoder();
        discardDevice();
        preference_ = requested;
        rerouted_.store(false);
        try {
            createDevice(!path_.empty());
        } catch (...) {
            preference_ = previous;
            activeDevice_ = previousActive;
            if (!path_.empty()) {
                state_ = "paused";
                unavailable_.store(true);
            }
            throw;
        }
        if (path_.empty()) {
            ma_device_uninit(&device_);
            deviceReady_ = false;
        }
        if (!path_.empty()) {
            try {
                startDecoder(current.at("position"));
            } catch (...) {
                stopDecoder();
                state_ = "paused";
                throw;
            }
            playing_.store(resume);
            muted_.store(!resume);
        }
        emit_("audio:output-reset", Json{});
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
        stopDecoder("stop");
        // Release the output while nothing is loaded; the next load starts it again.
        if (deviceReady_)
            ma_device_stop(&device_);
        current_->args = Json::object();
        path_.clear();
        inputPath_.clear();
        quality_.clear();
        duration_ = 0;
        current_->start_ = 0;
        current_->active_.load()->frames.store(0);
        current_->active_.load()->outputFrames.store(0);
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
        const bool reload = loadSession == session_ && args.value("identity", input) == path_;
        stopDecoder("completed", !reload);
        // Reloading the same session (quality switch) continues the same listen.
        if (loadSession != session_) {
            current_->listened_.store(0);
            current_->crossfadeSeekFrame.store(0);
        }
        current_->args = args;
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
        try {
            startDecoder(args.value("position", 0.0));
            if (current_->active_.load()->ring.available() == 0)
                throw Error("DECODE", "Audio decoder produced no samples");
        } catch (...) {
            stopDecoder();
            throw;
        }
        playing_.store(method == "audio.play");
        muted_.store(method != "audio.play");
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
    const double seekPosition = method == "audio.seek" ? args.at("position").get<double>() : 0;
    if (method == "audio.seek") {
        if (!std::isfinite(seekPosition) || seekPosition < 0)
            throw Error("INVALID_INPUT", "Seek position must be nonnegative");
    }
    try {
        if (method == "audio.pause") {
            fadeOut();
            playing_.store(false);
            state_ = "paused";
        } else if (method == "audio.resume") {
            if (!current_->decoder_)
                startDecoder(position());
            else if (state_ == "ended") {
                fadeOut();
                seekDecoder(0, *current_);
            }
            playing_.store(true);
            muted_.store(false);
            state_ = "playing";
        } else if (method == "audio.seek") {
            fadeOut();
            endTransition();
            const bool resume = playing_.load();
            const auto target = duration_ > 0 ? std::min(seekPosition, duration_) : seekPosition;
            if (current_->decoder_)
                seekDecoder(target, *current_);
            else
                startDecoder(target);
            current_->crossfadeSeekFrame.store(
                static_cast<std::uint64_t>(std::llround(target * rate_)));
            state_ = resume ? "playing" : "paused";
            muted_.store(!resume);
            emit_("audio:state-changed", snapshot());
            return snapshot().at("position");
        } else
            throw Error("UNSUPPORTED", "Unknown local audio operation");
    } catch (...) {
        if (method == "audio.seek" || method == "audio.resume") {
            stopDecoder();
            state_ = "paused";
            emit_("audio:state-changed", snapshot());
        }
        throw;
    }
    emit_("audio:state-changed", snapshot());
    return snapshot();
}
} // namespace cerise
