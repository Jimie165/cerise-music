#include "audio/player.hpp"
#include "audio/audio_timing.hpp"
#include "audio/tempo_processor.hpp"
#include "audio/volume_balance.hpp"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <format>
#include <numbers>
#include <print>
#include <ranges>
#include <utility>
namespace cerise {
namespace {
constexpr ma_uint32 channels = AudioDecoder::channels;
// Quality ids shared with AudioQualityId in music-catalog.ts.
// The label of a platform Dolby candidate; only DD+ JOC may keep it.
constexpr std::string_view dolbyAudioQuality = "dolbyAudio";
constexpr std::string_view dolbyAtmosQuality = "dolbyAtmos";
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
    auto* deck = player.pcmTail_.load();
    if (!deck)
        deck = player.fading_.load();
    if (!deck)
        deck = player.audible_.load();
    if (deck == player.nativeDeck_.load()) {
        // A PCM tail is published before its replacement becomes audible.
        deck = player.pcmTail_.load();
        if (!deck)
            return;
    }
    ma_uint32 copied = 0;
    const bool reactive = player.reactive_.load(std::memory_order_relaxed);
    while (copied < frameCount) {
        if (player.muted_.load() && player.rampSilent_.load())
            break;
        auto& buffer = *deck->active_.load();
        const bool fading = player.fading_.load() == deck;
        auto* following = fading ? (player.mixFollowing_.load() ? player.mixFollowing_.load()
                                                                : player.audible_.load())
                                 : player.queued_.load();
        const auto* clock = deck->clock.load();
        const bool smart = clock && clock->outgoing;
        const auto buffered = buffer.ring.available();
        const auto naturalEnd = deck->endFrame.load();
        const auto plannedEnd = smart ? static_cast<std::uint64_t>(std::llround(
                                            clock->points.back()[0] * deck->sampleRate))
                                      : 0;
        const auto end =
            smart ? (naturalEnd ? std::min(naturalEnd, plannedEnd) : plannedEnd) : naturalEnd;
        const auto head =
            static_cast<std::uint64_t>(std::llround(buffer.outputStart * deck->sampleRate)) +
            buffer.frames.load();
        const auto remaining = end > head ? end - head : 0;
        const auto requested = player.transitionFrames_.load();
        auto fade =
            smart ? static_cast<std::uint64_t>(std::llround(
                        (clock->points.back()[0] - clock->points.front()[0]) * deck->sampleRate))
                  : std::min<std::uint64_t>(requested, end / 2);
        if (following && !smart) {
            const auto nextEnd = following->endFrame.load();
            if (nextEnd)
                fade = std::min(fade, nextEnd / 2);
        }
        const auto cue = smart ? static_cast<std::uint64_t>(
                                     std::llround(clock->points.front()[0] * deck->sampleRate))
                               : end - fade;
        const auto seekFrame = deck->crossfadeSeekFrame.load();
        const bool skippedTransition = seekFrame && end && seekFrame >= cue;
        if (!fading && !skippedTransition && following && fade && end && !deck->failed_.load() &&
            !following->failed_.load()) {
            const auto ready = following->active_.load()->ring.available();
            // Commit only to an overlap already held as PCM. Late/slow sources get a
            // shorter transition as the outgoing track approaches EOF, or stay gapless.
            const auto preroll = smart ? deck->sampleRate / 2 : remaining;
            if (!deck->fadeTotal && remaining && head >= cue && ready >= preroll && buffered &&
                (!smart ||
                 std::min<std::uint64_t>(remaining, buffered) >= deck->sampleRate / 100)) {
                deck->fadeTotal = static_cast<ma_uint32>(remaining);
                deck->fadeRequested = requested;
                player.queued_.store(nullptr);
                player.fading_.store(deck);
                if (smart) {
                    deck->mixExitGain = 1;
                    deck->incomingBands.reset();
                    // A may still be using its sweeps to hand off from the previous mix.
                    deck->sweepLow.reset();
                    deck->sweepHigh.reset();
                    following->sweepLow.reset();
                    following->sweepHigh.reset();
                    following->bandWet = 1;
                    player.mixFollowing_.store(following);
                } else
                    player.audible_.store(following);
            }
            if (smart && !deck->fadeTotal && head > cue + frameCount)
                deck->mixMissed.store(true);
        }
        ma_uint32 available = frameCount - copied;
        if (player.muted_.load())
            available = std::min(
                available, static_cast<ma_uint32>(std::ceil(player.gateGain_ / player.rampStep_)));
        if (following && !deck->fadeTotal && end && fade && head < cue)
            available = static_cast<ma_uint32>(std::min<std::uint64_t>(available, cue - head));
        const bool mixing = following && deck->fadeTotal;
        const bool smartMixing = smart && mixing;
        if (mixing)
            available = std::min(available, deck->fadeTotal - deck->fadeDone);
        ma_uint32 oldCount = available, newCount = mixing ? available : 0;
        void* source = nullptr;
        void* nextSource = nullptr;
        buffer.ring.acquireRead(&oldCount, &source);
        if (mixing)
            following->active_.load()->ring.acquireRead(&newCount, &nextSource);
        const bool outgoingUnderrun = smartMixing && !oldCount && newCount;
        if (!oldCount && (outgoingUnderrun || deck->eof_.load() || deck->failed_.load())) {
            if (buffer.ring.available())
                continue;
            if (mixing) {
                // B already advanced through the overlap. Retire A before a refill can
                // reintroduce it at the wrong point on B's beat grid.
                following->recoveryGain = smartMixing ? 1 : deck->fadeInGain;
                player.fading_.store(nullptr);
                player.mixFollowing_.store(nullptr);
                following->normalGain = 1;
            } else if (deck->failed_.load()) {
                // A failed deck stays current so tick() reports the error instead of skipping.
                break;
            } else if (smart && following) {
                // A ended before the overlap. Let tick restore B to the start of the track.
                deck->mixMissed.store(true);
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
        // Leave about 0.5 dB of sample headroom while summing two mastered tracks.
        const auto peakCeiling = smartMixing && oldCount && newCount ? 0.94406F : 1.0F;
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
        // Switching volume balance glides over 200 ms instead of the 10 ms command ramp.
        const auto glide = [&player](float value, float target) {
            const auto step = player.rampStep_ / 20;
            return value + std::clamp(target - value, -step, step);
        };
        // A track's level is settled at its first frame, adopting a gain that arrived in time.
        const auto unheard = [](Deck& d) {
            if (d.listened_.load(std::memory_order_relaxed) != 0 ||
                d.pendingFrames.load(std::memory_order_relaxed) != 0)
                return false;
            if (const auto arrived = d.arrivingGain.exchange(Deck::gainLocked); arrived >= 0)
                d.balanceGain.store(arrived);
            return true;
        };
        // Only a deck mixing frames now is starting.
        const bool deckStarts = oldCount && unheard(*deck);
        const bool followingStarts = newCount && unheard(*following);
        const auto deckBalance = player.balanceTarget(*deck);
        const auto followingBalance = newCount ? player.balanceTarget(*following) : 1;
        if (deckStarts)
            deck->pcmBalance = deckBalance;
        if (followingStarts)
            following->pcmBalance = followingBalance;
        for (ma_uint32 i = 0; i < available; ++i) {
            if (smartMixing) {
                deck->bandWet = approach(deck->bandWet, 1.0F);
            } else {
                const auto step = player.rampStep_ / (deck->incomingBands ? 10.0F : 1.0F);
                deck->bandWet = std::max(0.0F, deck->bandWet - step);
                if (deck->bandWet == 0)
                    deck->incomingBands.reset();
            }
            deck->mixLevel = glide(deck->mixLevel, 1.0F);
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
            deck->pcmBalance = glide(deck->pcmBalance, deckBalance);
            if (newCount)
                following->pcmBalance = glide(following->pcmBalance, followingBalance);
            outgoing *= deck->pcmBalance;
            if (newCount)
                incoming *= following->pcmBalance;
            auto left = (oldCount ? input[i * channels] * outgoing : 0) +
                        (newCount ? nextInput[i * channels] * incoming : 0);
            auto right = (oldCount ? input[i * channels + 1] * outgoing : 0) +
                         (newCount ? nextInput[i * channels + 1] * incoming : 0);
            if (smartMixing) {
                const auto smooth = [](double value) {
                    const auto p = std::clamp(value, 0.0, 1.0);
                    return p * p * (3 - 2 * p);
                };
                const auto plannedFrames =
                    static_cast<double>(std::max<std::uint64_t>(1, fade - 1));
                const double p = std::min(1.0, (deck->fadeDone + i) / plannedFrames);
                const auto duration = clock->points.back()[0] - clock->points.front()[0];
                const auto time = p * duration;
                const auto g = clock->bandKnots.empty() ? mixGains(time, duration, clock->handover,
                                                                   clock->leadBeat, clock->leadBody)
                                                        : clock->bands(time);
                const auto sweep = !clock->filterKnots.empty();
                // Fade A while it still has PCM, even if the reader has not signalled EOF.
                const auto toEnd = deck->fadeTotal - 1 - deck->fadeDone - i;
                const auto remainingA = oldCount && buffered > i ? buffered - 1 - i : 0;
                const auto target = std::min(1.0F, static_cast<float>(std::min(toEnd, remainingA)) *
                                                       player.rampStep_);
                deck->mixExitGain = approach(deck->mixExitGain, target);
                if (newCount) {
                    const auto plannedRemaining =
                        fade > deck->fadeDone + i + 1 ? fade - deck->fadeDone - i - 1 : 0;
                    following->bandWet = approach(
                        following->bandWet,
                        std::min(1.0F, static_cast<float>(plannedRemaining) * player.rampStep_));
                    if (i + 1 == available)
                        following->incomingBands =
                            Deck::IncomingBands{{g[3], g[4], g[5]}, sweep, clock->flatBands};
                    following->mixLevel =
                        std::lerp(following->normalGain, 1.0F, static_cast<float>(smooth(p)));
                }
                if (sweep && (i == 0 || (deck->fadeDone + i) % 16 == 0)) {
                    const auto cutoff = clock->cutoffs(time);
                    deck->sweepLow.setCutoff(cutoff[0], deck->sampleRate);
                    deck->sweepHigh.setCutoff(cutoff[1], deck->sampleRate);
                    following->sweepLow.setCutoff(cutoff[2], following->sampleRate);
                    following->sweepHigh.setCutoff(cutoff[3], following->sampleRate);
                }
                const auto channel = [&](std::size_t c) {
                    const auto dryA = oldCount ? input[i * channels + c] : 0.0F;
                    const auto dryB = newCount ? nextInput[i * channels + c] : 0.0F;
                    float a = 0, b = 0;
                    if (clock->flatBands) {
                        a = dryA * static_cast<float>(g[0]);
                        b = dryB * static_cast<float>(g[3]);
                    } else {
                        if (oldCount)
                            a = deck->bands.process(dryA, c, g[0], g[1], g[2]);
                        if (newCount)
                            b = following->bands.process(dryB, c, g[3], g[4], g[5]);
                    }
                    if (sweep) {
                        a = deck->sweepLow.process(deck->sweepHigh.process(a, c), c);
                        b = following->sweepLow.process(following->sweepHigh.process(b, c), c);
                    }
                    // Blend the whole filter path in together, including a cold sweep.
                    if (oldCount && deck->bandWet < 1)
                        a = std::lerp(dryA, a, deck->bandWet);
                    if (clock->echoOut)
                        a = deck->echoOut.process(a, c, time, *clock->echoOut, duration,
                                                  deck->sampleRate);
                    if (newCount)
                        b = std::lerp(dryB, b, following->bandWet);
                    return std::array{a, b};
                };
                const auto [aL, bL] = channel(0);
                const auto [aR, bR] = channel(1);
                const auto [outL, outR] =
                    clock->reverbOut ? deck->reverbOut.process(aL, aR, time, *clock->reverbOut,
                                                               duration, deck->sampleRate)
                                     : std::array{aL, aR};
                const auto aGain =
                    deck->mixExitGain * deck->normalGain * deck->pcmBalance * deck->mixLevel;
                const auto bGain = newCount ? following->pcmBalance * following->mixLevel : 0.0F;
                left = outL * aGain + bL * bGain;
                right = outR * aGain + bR * bGain;
                if (static_cast<double>(deck->fadeDone + i) / deck->sampleRate >= clock->announce)
                    player.audible_.store(following);
                if (!newCount)
                    deck->mixMissed.store(true);
            } else if (const auto& bands = deck->incomingBands; bands && !mixing) {
                const auto channel = [&](std::size_t c) {
                    const auto dry = input[i * channels + c];
                    const auto& g = bands->gains;
                    auto wet = bands->flatBands ? dry * static_cast<float>(g[0])
                                                : deck->bands.process(dry, c, g[0], g[1], g[2]);
                    if (bands->sweep)
                        wet = deck->sweepLow.process(deck->sweepHigh.process(wet, c), c);
                    return std::lerp(dry, wet, deck->bandWet) * outgoing * deck->normalGain *
                           deck->mixLevel;
                };
                left = channel(0);
                right = channel(1);
            } else {
                // Return to dry output after the overlap.
                if (deck->bandWet > 0) {
                    const auto wetLeft = deck->bands.process(left, 0, 1, 1, 1);
                    const auto wetRight = deck->bands.process(right, 1, 1, 1, 1);
                    left = left * (1 - deck->bandWet) + wetLeft * deck->bandWet;
                    right = right * (1 - deck->bandWet) + wetRight * deck->bandWet;
                }
                left *= deck->normalGain * deck->mixLevel;
                right *= deck->normalGain * deck->mixLevel;
            }
            if (i < monoCount)
                mono[i] = (left + right) * 0.5F;
            auto tag = newCount ? OutputTag{following, following->active_.load(),
                                            oldCount ? deck : nullptr, oldCount ? &buffer : nullptr}
                                : OutputTag{deck, &buffer};
            const auto sourcePosition = [i](Deck* owner, Buffer* storage) {
                const auto outputTime =
                    storage->outputStart +
                    static_cast<double>(storage->frames.load() + i + 1) / owner->sampleRate;
                const auto* mapping = storage->clock.load();
                return mapping ? mapping->source(outputTime) : outputTime;
            };
            tag.currentPosition = sourcePosition(tag.current, tag.currentBuffer);
            if (tag.tail)
                tag.tailPosition = sourcePosition(tag.tail, tag.tailBuffer);
            player.outputFrame(samples + (copied + i) * channels, left, right, tag, peakCeiling);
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
                player.mixFollowing_.store(nullptr);
                if (smart) {
                    following->recoveryGain = 1;
                    following->normalGain = 1;
                    player.audible_.store(following);
                }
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
    transitionFrames_.store(autoMix_ ? 0 : static_cast<ma_uint32>(seconds * rate_));
    const auto budget =
        static_cast<ma_uint32>((autoMix_ && !spatial_ ? 2.0 : std::max(2.0, seconds + 1)) * rate_);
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
void Player::outputFrame(float* output, float left, float right, OutputTag tag,
                         float peakCeiling) noexcept {
    const auto target = volume_.load(std::memory_order_relaxed) *
                        pcmTransitionGain_.load(std::memory_order_relaxed);
    volumeGain_ += std::clamp(target - volumeGain_, -rampStep_, rampStep_);
    if (tag.current)
        tag.current->pendingFrames.fetch_add(1);
    if (tag.tail)
        tag.tail->pendingFrames.fetch_add(1);
    const auto frame =
        limiter_.process({left * volumeGain_, right * volumeGain_, tag}, peakCeiling);
    const bool muted = muted_.load();
    if (muted || frame.tag.current)
        gateGain_ =
            muted ? std::max(0.0F, gateGain_ - rampStep_) : std::min(1.0F, gateGain_ + rampStep_);
    output[0] = frame.left * gateGain_;
    output[1] = frame.right * gateGain_;
    rampSilent_.store(gateGain_ == 0);
    const auto account = [](Deck* deck, Buffer* buffer, double sourcePosition) {
        if (!deck)
            return;
        deck->listened_.fetch_add(1);
        buffer->outputFrames.fetch_add(1);
        buffer->outputPosition.store(sourcePosition);
        deck->pendingFrames.fetch_sub(1);
    };
    account(frame.tag.current, frame.tag.currentBuffer, frame.tag.currentPosition);
    account(frame.tag.tail, frame.tag.tailBuffer, frame.tag.tailPosition);
}
Json Player::outputs() {
    ma_device_info* infos = nullptr;
    ma_uint32 count = 0;
    maChecked(ma_context_get_devices(&context_, &infos, &count, nullptr, nullptr));
    devices_ = Json::array();
    deviceIds_.clear();
    if (spatial_ && !preference_)
        activeDevice_.reset();
    for (ma_uint32 i = 0; i < count; ++i) {
        deviceIds_.push_back(infos[i].id);
        const std::string name = infos[i].name;
        const auto key = std::format("{}:{}", std::to_underlying(context_.backend), name);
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
        for (auto [device, id] : std::views::zip(devices_, deviceIds_))
            if (device["id"] == *preference_) {
                config.playback.pDeviceID = &id;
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
void Player::cancelMixPlan() {
    const auto* clock = current_->clock.load();
    if (!clock || !clock->outgoing)
        return;
    const std::lock_guard lock(current_->progressMutex_);
    const auto source = current_->sourcePosition, boundary = clock->output(source);
    auto continuation = std::make_unique<MixClock>();
    // Retain the mapping of decoded and processor-buffered PCM; only future input returns
    // to native speed. Keep old clocks owned until the deck stops, for outstanding readers.
    for (const auto& point : clock->points)
        if (point[0] < boundary)
            continuation->points.push_back(point);
    continuation->points.push_back({boundary, source});
    continuation->points.push_back({boundary + 1, source + 1});
    const auto* mapping = continuation.get();
    current_->clocks.push_back(std::move(continuation));
    current_->clock.store(mapping);
    current_->active_.load()->clock.store(mapping);
    if (!current_->eof_.load())
        current_->endFrame.store(
            current_->sourceEndFrame
                ? static_cast<std::uint64_t>(std::llround(
                      mapping->output(static_cast<double>(current_->sourceEndFrame) / rate_) *
                      rate_))
                : 0);
}
void Player::cancelNext(bool restoreClock) {
    holdNext();
    spatialMix_.reset();
    if (restoreClock)
        cancelMixPlan();
    current_->fadeTotal = current_->fadeDone = 0;
    // An already audible deck must be adopted before it can be retired.
    if (next_ && audible_.load() != next_.get()) {
        spatialNext_.reset();
        spatialNextEntry_ = 0;
        spatialEndWaitUntil_ = 0;
        emit_("audio:next-cleared", {{"token", next_->args.at("token")}});
        stopDeck(*next_);
        next_.reset();
    }
}
void Player::dropIncomingClock() {
    if (!next_ || !next_->clock.load())
        return;
    seekDecoder(0, *next_);
    next_->normalGain = 1;
    next_->args.erase("mix_entry");
}
void Player::stopDecoder(std::string_view tailReason, bool clearNext) {
    if (spatial_) {
        spatial_->update();
        current_->listened_.fetch_add(static_cast<std::uint64_t>(spatial_->listenedMs()) * rate_ /
                                      1000);
        current_->active_.load()->outputPosition.store(spatial_->position());
        spatial_.reset();
        spatialBuffering_ = false;
    }
    fadeOut();
    playing_.store(false);
    endTransition(tailReason);
    nativeDeck_.store(nullptr);
    // With playing_ cleared and no callback in flight, the callback leaves the SPSC buffers
    // alone, so they can be reset without stopping the device.
    waitForCallback();
    resetOutput();
    if (clearNext)
        cancelNext(false);
    else
        clearSpatialMix();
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
void Player::startDecoder(double position, bool allowSpatial) {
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
    const auto prepared = position == 0 ? prepared_.take(inputPath_) : nullptr;
    current_->preparedPcm_.clear();
    if (prepared) {
        current_->decoder_ = std::move(prepared->decoder);
        current_->preparedPcm_ = std::move(prepared->pcm);
    } else
        current_->decoder_ = std::make_unique<AudioDecoder>(inputPath_, static_cast<int>(rate_));
    const bool joc = current_->decoder_->isDolbyJoc();
    if (!joc && quality_ == dolbyAudioQuality) {
        current_->decoder_.reset();
        current_->preparedPcm_.clear();
        throw Error("DECODE", "Dolby source is not DD+ JOC");
    }
    // The decoded format, not the label, decides the policy; a local JOC file has no label.
    assignLoudness(*current_, joc);
    if (joc) {
        if (quality_.empty())
            quality_ = dolbyAudioQuality;
        if (allowSpatial && !nullOutput_ && context_.backend == ma_backend_wasapi) {
            spatialEndpoint_ = preference_ && device_.playback.pID
                                   ? std::wstring(device_.playback.pID->wasapi)
                                   : std::wstring{};
            spatial_ = SpatialPlayback::open(inputPath_, spatialEndpoint_, position,
                                             volume_.load() * current_->spatialBalance);
            if (spatial_) {
                nativeDeck_.store(current_.get());
                cancelNext(false);
                current_->decoder_.reset();
                current_->preparedPcm_.clear();
                discardDevice();
                return;
            }
        }
    }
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
void Player::seekDecoder(double position, Deck& deck, bool preserveClock) {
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
    const bool heldClock = current && deck.clock.load() && !preserveClock;
    if (!preserveClock) {
        deck.clock.store(nullptr);
        for (auto& buffer : deck.buffers_)
            buffer.clock.store(nullptr);
        deck.clocks.clear();
    }
    deck.mixMissed.store(false);
    next.ring.reset();
    next.frames.store(0);
    next.outputFrames.store(0);
    next.outputPosition.store(position);
    next.clock.store(deck.clock.load());
    deck.bands.configure(rate_);
    deck.echoOut.configure(rate_);
    deck.reverbOut.configure(rate_);
    deck.bandWet = 0;
    deck.incomingBands.reset();
    deck.sampleRate = rate_;
    if (current && !heldClock)
        playing_.store(resume);
    try {
        if (alreadyReading || position > 0)
            deck.decoder_->seek(position);
        next.sourceStart = static_cast<std::uint64_t>(std::llround(position * rate_));
        next.outputStart = deck.clock.load() ? deck.clock.load()->output(position) : position;
        deck.sourceEndFrame = deck.decoder_->endFrame().value_or(0);
        const auto* mapping = deck.clock.load();
        deck.endFrame.store(
            deck.sourceEndFrame && mapping
                ? static_cast<std::uint64_t>(std::llround(
                      mapping->output(static_cast<double>(deck.sourceEndFrame) / rate_) * rate_))
                : deck.sourceEndFrame);
        deck.sourcePosition = position;
        // Reuse the decoded PCM to verify a source that has no local measurement yet.
        const bool measure = volumeBalance_.load() && !deck.loudnessMeasured && position == 0;
        deck.reader_ = std::jthread([this, &deck, &next, measure,
                                     initial = std::move(deck.preparedPcm_)](std::stop_token stop) {
            std::unique_ptr<LoudnessMeter> meter;
            // Measuring is incidental: a meter failure must never fail playback.
            const auto meterCall = [&](auto operation) {
                try {
                    operation();
                } catch (const std::exception& error) {
                    std::println(stderr, "[audio-balance] {}", error.what());
                    meter.reset();
                }
            };
            if (measure)
                meterCall([&] {
                    meter = std::make_unique<LoudnessMeter>(static_cast<int>(deck.sampleRate));
                });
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
                std::uint64_t written =
                    static_cast<std::uint64_t>(std::llround(next.outputStart * deck.sampleRate));
                std::unique_ptr<TempoProcessor> tempo;
                const auto finish = [&] {
                    {
                        const std::lock_guard lock(deck.progressMutex_);
                        deck.endFrame.store(written);
                        deck.eof_.store(true);
                    }
                    deck.progress_.notify_all();
                };
                while (!stop.stop_requested()) {
                    auto samples = first && !initial.empty() ? std::span<const float>(initial)
                                                             : deck.decoder_->read();
                    first = false;
                    std::vector<float> processed;
                    const bool end = samples.empty();
                    if (meter)
                        meterCall([&] {
                            if (!end) {
                                meter->push(samples);
                                return;
                            }
                            if (const auto result = meter->finish()) {
                                const std::lock_guard lock(deck.progressMutex_);
                                deck.measured = result;
                                deck.measuredReady.store(true);
                            }
                            meter.reset();
                        });
                    // Start priming on demand, then retain the processor for this reader even
                    // if AutoMix is disabled. Unity playback remains a sample-exact passthrough.
                    if (!tempo && (autoMix_.load() || deck.clock.load()))
                        tempo = std::make_unique<TempoProcessor>(static_cast<int>(deck.sampleRate));
                    if (tempo) {
                        if (end) {
                            tempo->finish();
                        }
                        while (!samples.empty()) {
                            const auto count = std::min(
                                samples.size(),
                                static_cast<std::size_t>(deck.sampleRate / 100) * channels);
                            const auto input = samples.first(count);
                            std::vector<float> block;
                            {
                                const std::lock_guard lock(deck.progressMutex_);
                                const auto* clock = deck.clock.load();
                                if (tempo && tempo->stretched() &&
                                    (!clock || deck.sourcePosition >= clock->stretchEnd)) {
                                    std::optional<std::size_t> remainingFrames;
                                    if (clock) {
                                        const auto joinFrame = static_cast<std::uint64_t>(
                                            std::llround(clock->output(deck.sourcePosition) *
                                                         deck.sampleRate));
                                        const auto produced = written + processed.size() / channels;
                                        remainingFrames =
                                            joinFrame > produced
                                                ? static_cast<std::size_t>(joinFrame - produced)
                                                : 0;
                                    }
                                    block = tempo->returnToNative(input, remainingFrames);
                                    tempo.reset();
                                } else if (tempo) {
                                    tempo->push(input,
                                                clock ? clock->rate(deck.sourcePosition) : 1);
                                } else {
                                    block.assign(input.begin(), input.end());
                                }
                                deck.sourcePosition +=
                                    static_cast<double>(count / channels) / deck.sampleRate;
                            }
                            samples = samples.subspan(count);
                            if (tempo)
                                block = tempo->pull();
                            processed.append_range(block);
                        }
                        if (end)
                            processed = tempo->pull();
                        samples = processed;
                    } else {
                        const std::lock_guard lock(deck.progressMutex_);
                        deck.sourcePosition +=
                            static_cast<double>(samples.size() / channels) / deck.sampleRate;
                    }
                    if (samples.empty() && end) {
                        finish();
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
                    if (end) {
                        finish();
                        return;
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
    deck.mixLevel = deck.mixExitGain = 1;
    deck.fadeInGain = 0;
    const bool restore = current ? (heldClock ? resume : playing_.exchange(false)) : false;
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
    const bool done = !spatialTail_ && !pcmTail_.load() && fading_.load() != retiring_.get() &&
                      retiring_->pendingFrames.load() == 0;

    const auto position =
        spatialTail_ ? spatialTail_->position() : retiring_->active_.load()->outputPosition.load();
    const auto heard =
        static_cast<std::int64_t>(retiring_->listened_.load() * 1000 / retiring_->sampleRate);
    return Json{{"done", done},
                {"position_ms", static_cast<std::int64_t>(position * 1000)},
                {"listened_ms", heard + (spatialTail_ ? spatialTail_->listenedMs() : 0)},
                {"reason", retiredReason_}};
}
void Player::releaseRetired() {
    finishSpatialTail("interrupted");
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
    const bool spatialAdvance = spatial_ || spatialNext_;
    if (spatialAdvance) {
        spatialTail_ = std::move(spatial_);
        spatial_ = std::move(spatialNext_);
        spatialNextEntry_ = 0;
        spatialEndWaitUntil_ = 0;
        nativeDeck_.store(spatial_ ? current_.get() : nullptr);
        spatialFadeProgress_ = 0;
        if (spatialFadeSeconds_ == 0 && spatialTail_)
            finishSpatialTail("completed");
    }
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
         spatialAdvance ? spatialFadeRequested_
                        : static_cast<double>(retiring_->fadeRequested) / retiring_->sampleRate},
        {"seconds", spatialAdvance
                        ? spatialFadeSeconds_
                        : static_cast<double>(retiring_->fadeTotal) / retiring_->sampleRate}};
    result["metadata"] = args.value("metadata", Json{});
    result["previous_session"] = previous;
    result["token"] = args.at("token");
    result["queue_index"] = args.value("queue_index", -1);
    emit_("audio:advanced", result);
    return args;
}
Json Player::snapshot() {
    return Json{
        {"session_id", session_},
        {"status", state_},
        {"path", path_.empty() ? Json{} : Json(path_)},
        {"position", position()},
        {"playback_rate", current_->clock.load() ? current_->clock.load()->rate(position()) : 1},
        {"spatial_playback", static_cast<bool>(spatial_)},
        {"spatial_next", hasSpatialNext()},
        {"mixing", spatialTail_ || pcmTail_.load() || fading_.load() != nullptr},
        {"duration", duration_ > 0 ? Json(duration_) : Json{}},
        {"quality", spatial_ && spatial_->atmosActive() ? Json(dolbyAtmosQuality)
                    : quality_.empty()                  ? Json{}
                                                        : Json(quality_)},
        {"volume", volume_.load()},
        {"buffering",
         playing_.load() && (spatial_ ? spatialBuffering_
                                      : !current_->eof_.load() &&
                                            current_->active_.load()->ring.available() == 0)},
        {"output_unavailable", !spatial_ && unavailable_.load()}};
}
double Player::position() const {
    return spatial_ ? spatial_->position() : current_->active_.load()->outputPosition.load();
}
std::int64_t Player::listenedMs() const {
    return static_cast<std::int64_t>(current_->listened_.load() * 1000 / rate_) +
           (spatial_ ? spatial_->listenedMs() : 0);
}
void Player::updateSystemMedia() {
    if (!systemMedia_)
        return;
    try {
        systemMedia_->update(snapshot());
    } catch (const std::exception& error) {
        emit_("smtc:error", {{"message", error.what()}});
        systemMedia_.reset();
    }
}
float Player::balanceTarget(const Deck& deck) const {
    return volumeBalance_.load(std::memory_order_relaxed)
               ? deck.balanceGain.load(std::memory_order_relaxed)
               : 1;
}
float Player::spatialBalance(Deck& deck) const {
    // MediaPlayer volume cannot exceed unity, so native Atmos playback is only attenuated.
    const auto target = std::min(1.0F, balanceTarget(deck));
    deck.spatialBalance += std::clamp(target - deck.spatialBalance, -0.1F, 0.1F);
    return deck.spatialBalance;
}
void Player::findDeckLoudness(Deck& deck) {
    // The key the track is remembered under: the source the main process names (an online
    // track's platform file), else its identity, else its canonical file. A different source of
    // the same song, its Atmos release included, is a different mix.
    const auto input = deck.args.at("path").get<std::string>();
    const auto identity = deck.args.value(
        "identity", loopbackStream(input) ? input : utf8(fs::weakly_canonical(path(input))));
    deck.loudnessKey = deck.args.value("loudness_key", identity);
    deck.measuredReady.store(false);
    auto found = findLoudness ? findLoudness(deck.loudnessKey) : StoredLoudness{};
    deck.stored = found.loudness;
    deck.loudnessStamp = std::move(found.stamp);
    deck.loudnessMeasured = deck.stored && deck.stored->source == LoudnessSource::measured;
    if (deck.loudnessMeasured)
        return;
    if (const auto level = deck.args.find("platform_loudness");
        level != deck.args.end() && level->is_object()) {
        const auto lufs = level->find("lufs"), peak = level->find("peak");
        if (lufs != level->end() && lufs->is_number() && peak != level->end() &&
            peak->is_number()) {
            const auto integrated = lufs->get<double>(), linearPeak = peak->get<double>();
            if (std::isfinite(integrated) && std::isfinite(linearPeak) && linearPeak > 0)
                deck.stored = Loudness{integrated, linearPeak, LoudnessSource::platform};
        }
    }
}
void Player::assignLoudness(Deck& deck, bool joc) {
    auto loudness = deck.stored;
    // The library's typical level describes stereo masters. An Atmos mix is delivered far
    // quieter (around -18 LUFS), and native Atmos playback is never measured, so an unmeasured
    // one keeps unity gain instead of being turned down further.
    if (joc && loudness && loudness->source == LoudnessSource::typical)
        loudness.reset();
    deck.balanceGain.store(loudness ? balanceGain(*loudness) : 1);
    // The deck is not audible yet: start at the target rather than gliding into it.
    deck.pcmBalance = balanceTarget(deck);
    deck.spatialBalance = std::min(1.0F, deck.pcmBalance);
}
void Player::saveMeasuredLoudness() {
    for (auto* deck : {current_.get(), next_.get(), retiring_.get()}) {
        if (!deck || !deck->measuredReady.exchange(false))
            continue;
        std::optional<Loudness> measured;
        {
            const std::lock_guard lock(deck->progressMutex_);
            measured = std::exchange(deck->measured, std::nullopt);
        }
        // The level found now applies from the next play; this one stays steady.
        deck->loudnessMeasured = true;
        if (measured && saveLoudness)
            saveLoudness(deck->loudnessKey, deck->loudnessStamp, *measured);
    }
}
void Player::takeMeasurement(const std::string& key, const std::string& stamp,
                             const Loudness& loudness) {
    // A playing track keeps its level; the queued one takes a late measurement if unheard.
    if (!next_ || next_->loudnessMeasured || next_->loudnessKey != key ||
        next_->loudnessStamp != stamp)
        return;
    const auto gain = balanceGain(loudness);
    if (spatialNext_) {
        // Native Atmos starts on this thread, so its level is set here.
        next_->balanceGain.store(gain);
        next_->spatialBalance = std::min(1.0F, balanceTarget(*next_));
    } else {
        // The callback adopts it at the first frame, unless the track has already started.
        auto open = Deck::gainOpen;
        if (!next_->arrivingGain.compare_exchange_strong(open, gain))
            return;
    }
    next_->stored = loudness;
    next_->loudnessMeasured = true;
}
void Player::spatialGains() {
    const auto angle = static_cast<float>(spatialFadeProgress_) * std::numbers::pi_v<float> / 2;
    const auto volume = volume_.load();
    const auto incoming =
        spatialFadeInSeconds_ > 0
            ? static_cast<float>(
                  std::min(1.0, spatialFadeProgress_ * spatialFadeSeconds_ / spatialFadeInSeconds_))
            : std::sin(angle);
    const auto outgoing = std::cos(angle);
    if (spatial_)
        spatial_->volume(volume * incoming * spatialBalance(*current_));
    if (spatialTail_)
        spatialTail_->volume(volume * outgoing * spatialBalance(*retiring_));
    if (!spatial_ || !spatialTail_)
        pcmTransitionGain_.store(spatial_ ? outgoing : incoming);
}
void Player::finishSpatialTail(std::string_view reason) {
    if (!spatialTail_ && !pcmTail_.load())
        return;
    if (spatialTail_) {
        if ((reason == "interrupted" || reason == "completed") && playing_.load()) {
            try {
                spatialTail_->rampVolume(0);
            } catch (const Error& error) {
                std::println(stderr, "[audio-spatial] {}", error.what());
            }
        }
        spatialTail_->update();
        retiring_->active_.load()->outputPosition.store(spatialTail_->position());
        retiring_->listened_.fetch_add(static_cast<std::uint64_t>(spatialTail_->listenedMs()) *
                                       retiring_->sampleRate / 1000);
        spatialTail_.reset();
    }
    if (pcmTail_.load()) {
        if (reason == "interrupted")
            fadeOut();
        pcmTail_.store(nullptr);
        waitForCallback();
        discardDevice();
        resetOutput();
        rerouted_.store(false);
        unavailable_.store(false);
    }
    pcmTransitionGain_.store(1);
    retiredReason_ = reason;
    if (spatial_) {
        try {
            spatial_->rampVolume(volume_.load() * current_->spatialBalance);
        } catch (const Error& error) {
            std::println(stderr, "[audio-spatial] {}", error.what());
        }
    }
}
void Player::clearSpatialMix() {
    if (!spatialMix_)
        return;
    spatialMix_.reset();
    if (next_->decoder_ && next_->start_ > 0) {
        try {
            seekDecoder(0, *next_);
        } catch (const std::exception& error) {
            std::println(stderr, "[audio-spatial] {}", error.what());
            cancelNext();
        }
    }
}
SpatialPlayback::Status Player::prepareSpatialEntry(double entry) {
    using Status = SpatialPlayback::Status;
    try {
        const auto opened = spatialNext_->openingStatus();
        if (opened != Status::ready)
            return opened;
        const auto status = spatialNext_->update();
        if (status != Status::ready)
            return status;
        if (entry != spatialNextEntry_) {
            spatialNext_->seek(entry);
            spatialNextEntry_ = entry;
            return Status::buffering;
        }
        // Keep the entry on the planned phrase and account for the position Windows landed on.
        const auto offset = spatialNext_->position() - entry;
        return offset >= -0.3 && offset <= 0.05 ? Status::ready : Status::failed;
    } catch (const Error& error) {
        std::println(stderr, "[audio-spatial] {}", error.what());
        return Status::failed;
    }
}
void Player::beginSpatialTransition(double duration, double position) {
    const auto* mix = spatialMix_ ? &*spatialMix_ : nullptr;
    if (!spatialArmed_ || advanced() || spatialTransitionActive() || fading_.load())
        return;
    spatialEndWaitUntil_ = 0;
    const auto remaining =
        (mix ? std::min(duration, mix->cue + mix->duration) : duration) - position;
    const bool overlap =
        autoMix_ ? mix != nullptr
                 : crossfadeSeconds_ > 0 && remaining <= std::min(crossfadeSeconds_, duration / 2);
    if (!overlap && (!spatialNext_ || spatialNextEntry_ == 0))
        return;
    if (mix && (position > mix->cue + 0.15 || remaining <= 0)) {
        clearSpatialMix();
        return;
    }
    const auto entry = mix ? mix->entry : 0.0;
    const auto status = spatialNext_ ? prepareSpatialEntry(entry) : SpatialPlayback::Status::ready;
    if (!playing_.load() || !overlap || remaining <= 0)
        return;
    if (mix && status == SpatialPlayback::Status::failed) {
        clearSpatialMix();
        return;
    }
    if (status != SpatialPlayback::Status::ready)
        return;
    const auto nextDuration =
        spatialNext_ ? spatialNext_->duration() : next_->args.value("duration", 0.0);
    const auto actualEntry = spatialNext_ ? spatialNext_->position() : entry;
    if (mix && nextDuration > 0 && actualEntry + mix->duration > nextDuration + 0.05) {
        clearSpatialMix();
        return;
    }
    if (mix ? position < mix->cue : nextDuration > 0 && remaining > nextDuration / 2)
        return;
    const auto preroll = mix ? std::min(0.5, remaining) : remaining;
    if (!spatialNext_ && (next_->failed_.load() || next_->active_.load()->ring.available() <
                                                       static_cast<std::uint64_t>(preroll * rate_)))
        return;
    if (startSpatialTransition(remaining, mix ? mix->duration : crossfadeSeconds_, actualEntry,
                               mix ? mix->fadeIn : 0))
        return;
    if (mix)
        clearSpatialMix();
    else
        cancelNext();
}
bool Player::advanceSpatialAtEnd() {
    if (!next_ || advanced() || !playing_.load() || spatialTransitionActive())
        return false;
    clearSpatialMix();
    if (!next_)
        return false;
    if (spatialNext_) {
        const auto status = prepareSpatialEntry(0);
        if (status == SpatialPlayback::Status::buffering) {
            // A rewind already in flight can still reuse this player at the track boundary.
            const auto now = steadyMilliseconds();
            if (!spatialEndWaitUntil_)
                spatialEndWaitUntil_ = now + 500;
            return now < spatialEndWaitUntil_;
        }
        if (status != SpatialPlayback::Status::ready)
            return false;
    } else if (next_->failed_.load() || next_->active_.load()->ring.available() == 0) {
        return false;
    }
    return startSpatialTransition(0, 0, 0, 0);
}
bool Player::startSpatialTransition(double remaining, double requested, double entry,
                                    double fadeIn) {
    const bool overlap = remaining > 0;
    if (!spatialNext_ && (!deviceReady_ || rerouted_.load() || unavailable_.load() ||
                          !ma_device_is_started(&device_) || outputFormatChanged()))
        return false;
    try {
        if (spatialNext_) {
            if (!overlap)
                spatialNext_->volume(volume_.load() * next_->spatialBalance);
            spatialNext_->play();
        }
    } catch (const Error& error) {
        std::println(stderr, "[audio-spatial] {}", error.what());
        return false;
    }
    if (!spatial_) {
        if (overlap)
            pcmTail_.store(current_.get());
        else
            discardDevice();
        nativeDeck_.store(next_.get());
    } else if (!spatialNext_) {
        // The running WASAPI callback has been silent while the native deck owns playback.
        pcmTransitionGain_.store(overlap ? 0.0F : 1.0F);
        volumeGain_ = 0;
        muted_.store(false);
    }
    spatialFadeSeconds_ = remaining;
    spatialFadeRequested_ = requested;
    spatialFadeEntry_ = entry;
    spatialFadeInSeconds_ = fadeIn;
    if (spatial_)
        current_->sampleRate = rate_;
    if (entry > 0)
        next_->args["mix_entry"] = entry;
    spatialMix_.reset();
    audible_.store(next_.get());
    return true;
}
void Player::updateSpatialTransition(SpatialPlayback::Status status) {
    if (!spatialTail_ && !pcmTail_.load())
        return;
    const auto* pcm = pcmTail_.load();
    const auto tailStatus = spatialTail_ ? spatialTail_->update()
                            : pcm->failed_.load() || unavailable_.load() || rerouted_.load()
                                ? SpatialPlayback::Status::failed
                            : pcm->eof_.load() && pcm->active_.load()->ring.available() == 0 &&
                                    pcm->pendingFrames.load() == 0
                                ? SpatialPlayback::Status::ended
                                : SpatialPlayback::Status::ready;
    spatialFadeProgress_ =
        std::clamp((position() - spatialFadeEntry_) / spatialFadeSeconds_, 0.0, 1.0);
    if (status == SpatialPlayback::Status::failed || status == SpatialPlayback::Status::ended ||
        tailStatus == SpatialPlayback::Status::failed ||
        tailStatus == SpatialPlayback::Status::ended || spatialFadeProgress_ >= 1) {
        finishSpatialTail(tailStatus == SpatialPlayback::Status::failed ? "error" : "completed");
        emit_("audio:state-changed", snapshot());
    } else if (playing_.load()) {
        try {
            spatialGains();
        } catch (const Error& error) {
            std::println(stderr, "[audio-spatial] {}", error.what());
            finishSpatialTail("interrupted");
            emit_("audio:state-changed", snapshot());
        }
    }
}
std::optional<Player::Outcome> Player::tick() {
    std::optional<Outcome> outcome;
    saveMeasuredLoudness();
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
    if (spatial_) {
        const bool wasAtmos = spatial_->atmosActive(), wasBuffering = spatialBuffering_;
        const auto status = spatial_->update();
        spatialBuffering_ = status == SpatialPlayback::Status::buffering;
        updateSpatialTransition(status);
        if (playing_.load() && !spatialTail_ && !pcmTail_.load() &&
            current_->spatialBalance != std::min(1.0F, balanceTarget(*current_))) {
            try {
                spatial_->volume(volume_.load() * spatialBalance(*current_));
            } catch (const Error& error) {
                std::println(stderr, "[audio-balance] {}", error.what());
            }
        }
        if (deviceReady_ && !pcmTail_.load() && (rerouted_.load() || unavailable_.load())) {
            if (next_ && !hasSpatialNext())
                cancelNext();
            discardDevice();
            rerouted_.store(false);
            unavailable_.store(false);
        }
        if (status == SpatialPlayback::Status::ready)
            beginSpatialTransition(spatial_->duration(), position());
        if (status == SpatialPlayback::Status::failed) {
            const auto at = position();
            const bool resume = playing_.load();
            stopDecoder();
            try {
                startDecoder(at, false);
                playing_.store(resume);
                muted_.store(!resume);
            } catch (const std::exception& error) {
                stopDecoder();
                state_ = "paused";
                emit_("audio:playback-error",
                      {{"session_id", session_}, {"message", error.what()}});
                outcome = Outcome{"error", error.what()};
            }
            emit_("audio:state-changed", snapshot());
        } else if (status == SpatialPlayback::Status::ended && playing_.load() &&
                   !advanceSpatialAtEnd()) {
            playing_.store(false);
            cancelNext();
            state_ = "ended";
            emit_("audio:state-changed", snapshot());
            emit_("audio:ended", session_);
            outcome = Outcome{"completed", {}};
        } else if (wasAtmos != spatial_->atmosActive() || wasBuffering != spatialBuffering_) {
            emit_("audio:state-changed", snapshot());
        }
        if (spatial_ && reactive_.load()) {
            if (!spatialPulse_ || spatialPulse_->input() != inputPath_) {
                spatialPulse_.reset();
                pulse_.reset();
                spatialPulse_ =
                    std::make_unique<SpatialPulse>(inputPath_, static_cast<int>(rate_), position());
            }
            spatialPulse_->follow(position(), spatialMono_);
            pulseReports_.clear();
            pulse_.push(spatialMono_, pulseReports_);
            emitPulse();
        } else
            spatialPulse_.reset();
        updateSystemMedia();
        return outcome;
    }
    spatialPulse_.reset();
    if (current_->mixMissed.exchange(false) ||
        (retiring_ && retiring_->mixMissed.exchange(false))) {
        endTransition("interrupted");
        // Keep the queued track so the pair still plays back to back, from its own start.
        holdNext();
        dropIncomingClock();
        current_->normalGain = 1;
        if (current_->clock.load()) {
            if (current_->eof_.load() && current_->active_.load()->ring.available() == 0)
                cancelMixPlan();
            else
                seekDecoder(position(), *current_);
        }
        armNext();
        emit_("audio:mix-skipped",
              {{"reason", "Audio supply could not sustain the planned transition"}});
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
    updateSystemMedia();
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
    const auto pcmStatus =
        current_->failed_.load() ? SpatialPlayback::Status::failed
        : current_->eof_.load() && current_->active_.load()->ring.available() == 0
            ? SpatialPlayback::Status::ended
            : SpatialPlayback::Status::ready;
    updateSpatialTransition(pcmStatus);
    if (hasSpatialNext() && pcmStatus == SpatialPlayback::Status::ready && !unavailable_.load())
        beginSpatialTransition(duration_, position());
    if (hasSpatialNext() && pcmStatus == SpatialPlayback::Status::ended && playing_.load() &&
        limiter_.pending() == 0 && current_->pendingFrames.load() == 0 && !advanceSpatialAtEnd())
        cancelNext();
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
        emitPulse();
    }
    return outcome;
}
void Player::emitPulse() {
    if (pulseReports_.empty())
        return;
    const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
                         std::chrono::system_clock::now().time_since_epoch())
                         .count();
    emit_("audio:pulse",
          {{"generation", session_}, {"reports", pulseReports_}, {"sent_at_ms", now}});
}
Json Player::dispatch(std::string_view method, const Json& args, std::uint64_t loadSession) {
    if (method == "audio.setVolumeBalance") {
        // Gains are known per deck, so every loaded track follows at once.
        volumeBalance_.store(args.at("enabled").get<bool>());
        return nullptr;
    }
    if (method == "audio.setAutoMix") {
        const bool enabled = args.at("enabled");
        if (enabled == autoMix_)
            return nullptr;
        autoMix_ = enabled;
        setCrossfade(crossfadeSeconds_);
        if (!enabled) {
            holdNext();
            // Audible overlaps finish naturally; withdraw only unstarted plans.
            if (!fading_.load() && !advanced()) {
                clearSpatialMix();
                cancelMixPlan();
                dropIncomingClock();
                armNext();
            }
        }
        return nullptr;
    }
    if (method == "audio.setMixPlan") {
        if (!autoMix_ || !next_ || advanced() || spatialTail_ || pcmTail_.load() ||
            fading_.load() || args.at("session").get<std::uint64_t>() != session_ ||
            args.at("token") != next_->args.at("token"))
            return false;
        if (args.contains("spatial")) {
            if (!spatial_ && !hasSpatialNext())
                return false;
            const auto& plan = args.at("spatial");
            if (plan.is_null()) {
                clearSpatialMix();
                return true;
            }
            const SpatialMix mix{plan.at("a_start"), plan.at("b_entry"), plan.at("duration"),
                                 plan.at("fade_in")};
            if (!std::isfinite(mix.cue) || !std::isfinite(mix.entry) ||
                !std::isfinite(mix.duration) || !std::isfinite(mix.fadeIn) || mix.cue < 0 ||
                mix.entry < 0 || mix.duration <= 0 || mix.duration > 12 || mix.fadeIn < 0 ||
                mix.fadeIn > mix.duration || mix.cue + mix.duration > duration_ + 0.1 ||
                mix.entry + mix.duration > next_->args.value("duration", 0.0) + 0.05)
                throw Error("INVALID_INPUT", "Spatial mix plan is outside track coverage");
            if (position() >= mix.cue) {
                clearSpatialMix();
                return false;
            }
            if (!hasSpatialNext() && next_->start_ != mix.entry) {
                try {
                    seekDecoder(mix.entry, *next_);
                } catch (const std::exception& error) {
                    std::println(stderr, "[audio-spatial] {}", error.what());
                    cancelNext();
                    return false;
                }
            }
            spatialMix_ = mix;
            return true;
        }
        if (spatial_ || hasSpatialNext())
            return false;
        auto a = std::make_unique<MixClock>(MixClock::parse(args.at("clock_a")));
        auto b = std::make_unique<MixClock>(MixClock::parse(args.at("clock_b")));
        const double cue = args.at("a_start"), entry = args.at("b_entry"),
                     duration = args.at("duration"), handover = args.at("handover"),
                     announce = args.at("announce"), gain = args.at("incoming_gain");
        a->setBands(args.value("band_knots", Json::array()), duration);
        const auto filters = args.value("filter_knots", Json::array());
        if (!filters.is_array() || !filters.empty())
            a->setFilters(filters, duration);
        a->setEchoOut(args.value("echo_out", Json(nullptr)), duration);
        a->setReverbOut(args.value("reverb_out", Json(nullptr)), duration);
        if (!std::isfinite(duration) || !std::isfinite(handover) || !std::isfinite(gain) ||
            duration <= 0 || handover <= 0 || handover >= duration || !std::isfinite(announce) ||
            announce <= 0 || announce >= duration || gain < 0.5 || gain > 2 ||
            std::abs(a->points.front()[0]) > 1e-6 || std::abs(b->points.front()[0]) > 1e-6 ||
            std::abs(a->points.front()[1] - cue) > 1e-6 ||
            std::abs(b->points.front()[1] - entry) > 1e-6 ||
            std::abs(a->points.back()[0] - duration) > 1e-6 ||
            std::abs(b->points.back()[0] - duration) > 1e-6 || a->points.back()[1] > duration_ ||
            b->points.back()[1] > next_->args.value("duration", 0.0))
            throw Error("INVALID_INPUT", "Mix plan is outside track coverage");
        if (position() + 4 >= cue || (current_->clock.load() && current_->clock.load()->outgoing))
            return false;
        const auto origin = current_->clock.load() ? current_->clock.load()->output(cue) : cue;
        for (auto& point : a->points)
            point[0] += origin;
        a->outgoing = true;
        a->handover = handover;
        a->announce = announce;
        a->leadBeat = args.at("lead_beat").get<bool>();
        a->leadBody = args.at("lead_body").get<bool>();
        // The outgoing effects are idle until the new plan is published and starts.
        current_->echoOut.reset();
        current_->reverbOut.reset();
        const auto* incoming = b.get();
        next_->clocks.push_back(std::move(b));
        next_->clock.store(incoming);
        next_->preparedPcm_.clear();
        seekDecoder(entry, *next_, true);
        {
            std::unique_lock lock(next_->progressMutex_);
            next_->progress_.wait_for(lock, std::chrono::seconds(2), [&] {
                return next_->active_.load()->ring.available() >= rate_ / 2 ||
                       next_->failed_.load() || next_->eof_.load();
            });
        }
        if (position() + 3 >= cue || next_->active_.load()->ring.available() < rate_ / 2) {
            seekDecoder(0, *next_);
            return false;
        }
        next_->normalGain = static_cast<float>(gain);
        next_->args["mix_entry"] = entry;
        const auto* outgoing = a.get();
        current_->clocks.push_back(std::move(a));
        {
            const std::lock_guard lock(current_->progressMutex_);
            current_->clock.store(outgoing);
            current_->active_.load()->clock.store(outgoing);
            if (!current_->eof_.load() && current_->sourceEndFrame)
                current_->endFrame.store(static_cast<std::uint64_t>(std::llround(
                    outgoing->output(static_cast<double>(current_->sourceEndFrame) / rate_) *
                    rate_)));
        }
        return true;
    }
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
        holdNext();
        if (mixFollowing_.load() || advanced())
            return false;
        cancelNext();
        const auto input = args.at("path").get<std::string>();
        if (input.empty())
            return true;
        if (spatialTail_ || pcmTail_.load())
            return false;
        const bool overlap = autoMix_ || crossfadeSeconds_ > 0;
        const auto allowSpatial = overlap && !nullOutput_ && context_.backend == ma_backend_wasapi;
        const auto ready = prepared_.take(input, allowSpatial);
        if (!ready)
            return false;
        const bool joc = ready->decoder->isDolbyJoc();
        // A labelled Dolby candidate that is not JOC loads normally, where it is rejected.
        if (!joc && ((spatial_ && !overlap) || args.value("quality", "") == dolbyAudioQuality))
            return false;
        auto deck = std::make_unique<Deck>();
        // A native deck can become the current deck before a PCM fallback or reload.
        const auto fadeFrames =
            spatial_ ? static_cast<ma_uint32>(crossfadeSeconds_ * rate_) : transitionFrames_.load();
        for (auto& buffer : deck->buffers_) {
            buffer.ring.setSampleRate(rate_);
            buffer.ring.setBudget(std::max(rate_ * 2, fadeFrames + rate_));
        }
        deck->args = args;
        findDeckLoudness(*deck);
        assignLoudness(*deck, joc);
        if (joc) {
            if (!spatial_)
                spatialEndpoint_ = preference_ && device_.playback.pID
                                       ? std::wstring(device_.playback.pID->wasapi)
                                       : std::wstring{};
            spatialNext_ = SpatialPlayback::open(input, spatialEndpoint_, 0, 0, false);
            if (deck->args.value("quality", "").empty())
                deck->args["quality"] = dolbyAudioQuality;
        }
        if (!spatialNext_) {
            deck->decoder_ = std::move(ready->decoder);
            deck->preparedPcm_ = std::move(ready->pcm);
            seekDecoder(0, *deck);
        }
        next_ = std::move(deck);

        return true;
    }
    if (method == "audio.prepare") {
        const auto input = args.at("path").get<std::string>();
        if (input.empty()) {
            prepared_.cancel();
            return false;
        }
        const bool overlap = autoMix_ || crossfadeSeconds_ > 0;
        if (spatial_ && !overlap)
            return false;
        if (!deviceReady_)
            createDevice();
        const auto allowSpatial = overlap && !nullOutput_ && context_.backend == ma_backend_wasapi;
        if (loopbackStream(input))
            return prepared_.prepare(input, static_cast<int>(rate_), allowSpatial);
        const auto file = fs::weakly_canonical(path(input));
        localFile(file);
        return prepared_.prepare(utf8(file), static_cast<int>(rate_), allowSpatial);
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
                if (spatial_ && resume)
                    spatial_->play();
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
        if (!path_.empty())
            emit_("audio:state-changed", snapshot());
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
        if (spatialTail_ || pcmTail_.load()) {
            volume_.store(volume);
            if (playing_.load())
                spatialGains();
        } else if (spatial_)
            spatial_->volume(volume * current_->spatialBalance);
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
        current_->active_.load()->outputPosition.store(0);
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
            current_->normalGain = 1;
            current_->listened_.store(0);
            current_->crossfadeSeekFrame.store(0);
        }
        current_->args = args;
        findDeckLoudness(*current_);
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
            if (spatial_) {
                if (method == "audio.play")
                    spatial_->play();
            } else if (current_->active_.load()->ring.available() == 0)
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
        if (spatial_) {
            if (method == "audio.pause") {
                if (pcmTail_.load())
                    fadeOut();
                if (spatialTail_)
                    spatialTail_->pause();
                spatial_->pause();
                playing_.store(false);
                state_ = "paused";
            } else if (method == "audio.resume") {
                if (state_ == "ended")
                    spatial_->seek(0);
                spatial_->play();
                if (spatialTail_)
                    spatialTail_->play();
                if (pcmTail_.load())
                    muted_.store(false);
                playing_.store(true);
                state_ = "playing";
            } else if (method == "audio.seek") {
                finishSpatialTail("interrupted");
                clearSpatialMix();
                spatial_->seek(duration_ > 0 ? std::min(seekPosition, duration_) : seekPosition);
                emit_("audio:state-changed", snapshot());
                return position();
            } else {
                throw Error("UNSUPPORTED", "Unknown local audio operation");
            }
            emit_("audio:state-changed", snapshot());
            return snapshot();
        }
        if (method == "audio.pause") {
            if (spatialTail_) {
                muted_.store(true);
                try {
                    spatialTail_->rampVolume(0);
                    spatialTail_->pause();
                } catch (...) {
                    muted_.store(false);
                    throw;
                }
            }
            fadeOut();
            playing_.store(false);
            state_ = "paused";
        } else if (method == "audio.resume") {
            if (spatialTail_) {
                spatialTail_->volume(0);
                spatialTail_->play();
            }
            if (!current_->decoder_) {
                startDecoder(position());
                if (spatial_)
                    spatial_->play();
            } else if (state_ == "ended") {
                fadeOut();
                seekDecoder(0, *current_);
            }
            playing_.store(true);
            muted_.store(false);
            state_ = "playing";
            if (spatialTail_) {
                const auto angle =
                    static_cast<float>(spatialFadeProgress_) * std::numbers::pi_v<float> / 2;
                spatialTail_->rampVolume(volume_.load() * std::cos(angle) *
                                         retiring_->spatialBalance);
            }
        } else if (method == "audio.seek") {
            fadeOut();
            endTransition(spatialTail_ ? "interrupted" : "completed");
            clearSpatialMix();
            dropIncomingClock();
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
