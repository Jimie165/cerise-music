#include "audio_timing.hpp"
#include "output_limiter.hpp"
#include "pcm_queue.hpp"
#include <cmath>
#include <cstdio>
#include <stdexcept>
#include <thread>

namespace {
void check(bool condition, const char* message) {
    if (!condition)
        throw std::runtime_error(message);
}
void queueTest() {
    cerise::PcmQueue queue;
    constexpr std::uint32_t total = 2000000;
    std::jthread writer([&](std::stop_token stop) {
        std::uint32_t written = 0;
        while (written < total && !stop.stop_requested()) {
            ma_uint32 count = std::min(2048U, total - written);
            void* destination = nullptr;
            queue.acquireWrite(&count, &destination);
            if (!count) {
                std::this_thread::yield();
                continue;
            }
            auto* samples = static_cast<float*>(destination);
            for (ma_uint32 i = 0; i < count; ++i) {
                samples[i * 2] = static_cast<float>(written + i);
                samples[i * 2 + 1] = -samples[i * 2];
            }
            queue.commitWrite(count);
            written += count;
        }
    });
    std::uint32_t read = 0, change = 0, version = 0;
    while (read < total) {
        if (read >= change) {
            constexpr std::array<ma_uint32, 4> budgets{cerise::AudioDecoder::rate * 2,
                                                       cerise::AudioDecoder::rate * 13, 4096,
                                                       cerise::AudioDecoder::rate * 3};
            queue.setBudget(budgets[version++ % budgets.size()]);
            change = read + 10000;
        }
        ma_uint32 count = std::min(997U, total - read);
        void* source = nullptr;
        queue.acquireRead(&count, &source);
        if (!count) {
            std::this_thread::yield();
            continue;
        }
        const auto* samples = static_cast<const float*>(source);
        for (ma_uint32 i = 0; i < count; ++i) {
            check(samples[i * 2] == static_cast<float>(read + i),
                  "PCM queue lost or repeated a frame during growth/wrap");
            check(samples[i * 2 + 1] == -samples[i * 2], "PCM queue corrupted stereo data");
        }
        queue.commitRead(count);
        read += count;
    }
    writer.join();
    check(queue.available() == 0, "PCM queue failed to drain");
}
struct Tag {
    bool current = false;
};
using Limiter = cerise::OutputLimiter<Tag>;
void progressTimeoutTest() {
    const auto start = std::chrono::steady_clock::now();
    cerise::waitForAudioProgress([] { return true; });
    const auto elapsed = std::chrono::steady_clock::now() - start;
    check(elapsed >= cerise::audioProgressTimeout, "stalled callback wait ended before deadline");
    check(elapsed < std::chrono::seconds(1), "stalled callback wait did not terminate");
    cerise::waitForAudioProgress([] { return false; });
    check(cerise::audioRampFrames == cerise::AudioDecoder::rate / 100,
          "ramp duration must be ten milliseconds");
}
void overloadTest() {
    Limiter limiter;
    constexpr std::size_t count = 100000;
    std::array<float, count> input{};
    std::uint32_t random = 7;
    for (std::size_t i = 0; i < count; ++i) {
        random = random * 1664525U + 1013904223U;
        input[i] = 0.2F + static_cast<float>(random % 3800) / 1000;
    }
    input[0] = 4; // The first peak must be anticipated during priming too.
    float previousGain = 1;
    for (std::size_t i = 0; i < count + Limiter::latency; ++i) {
        const auto output = limiter.process(
            i < count ? Limiter::Frame{input[i], -input[i] / 2, {true}} : Limiter::Frame{});
        if (!output.tag.current)
            continue;
        const auto gain = output.left / input[i - Limiter::latency];
        check(std::abs(output.left) <= 1.000001F, "dense/startup peaks exceeded full scale");
        check(output.right == -output.left / 2, "dense peaks changed stereo image");
        if (i > Limiter::latency)
            check(previousGain - gain <= 1.0F / static_cast<float>(Limiter::latency) + 0.00001F,
                  "dense peaks caused an instantaneous attack");
        previousGain = gain;
    }
    check(limiter.pending() == 0, "dense peak tail failed to drain");
}
void limiterTest(float volume) {
    Limiter limiter;
    constexpr std::size_t count = 8192, peak = 1024;
    std::size_t outputCount = 0;
    float previousGain = 1;
    for (std::size_t i = 0; i < count + Limiter::latency; ++i) {
        const float input = i == peak ? 1.8F : 0.4F;
        const auto output = limiter.process(
            i < count ? Limiter::Frame{input * volume, input * volume * 0.5F, {true}}
                      : Limiter::Frame{});
        if (!output.tag.current) {
            check(i < Limiter::latency, "lookahead dropped an audio frame");
            continue;
        }
        check(outputCount == i - Limiter::latency, "lookahead latency changed");
        check(std::abs(output.left) <= 1.000001F, "lookahead failed to limit a peak");
        check(std::abs(output.right - output.left * 0.5F) < 0.000001F,
              "limiter changed stereo image");
        const float original = (outputCount == peak ? 1.8F : 0.4F) * volume;
        const float gain = output.left / original;
        if (volume < 1)
            check(std::abs(output.left - original) < 0.000001F, "low-volume audio was compressed");
        check(previousGain - gain <= 1.0F / static_cast<float>(Limiter::latency) + 0.00001F,
              "limiter attacked instantaneously");
        check(gain - previousGain <= 1.0F / (cerise::AudioDecoder::rate * 0.05F) + 0.00001F,
              "limiter release jumped");
        if (volume == 1 && outputCount == peak - Limiter::latency / 2)
            check(gain < 0.9F, "limiter did not anticipate the peak");
        previousGain = gain;
        ++outputCount;
    }
    check(outputCount == count && limiter.pending() == 0, "EOF flush lost the tail");
    for (std::size_t i = 0; i < 100; ++i)
        limiter.process({0.5F, 0.5F, {true}});
    unsigned released = 0;
    limiter.reset([&](Tag) { ++released; });
    check(released == 100 && limiter.pending() == 0, "seek/reset left stale audio");
    for (std::size_t i = 0; i < Limiter::latency + 1; ++i) {
        const auto frame = limiter.process({});
        check(!frame.tag.current && frame.left == 0 && frame.right == 0,
              "reset leaked stale samples");
    }
}
} // namespace
int main() {
    try {
        queueTest();
        progressTimeoutTest();
        limiterTest(1);
        limiterTest(0.3F);
        overloadTest();
        std::puts("PCM growth/wrap and lookahead tests passed");
    } catch (const std::exception& error) {
        std::fputs(error.what(), stderr);
        std::fputc('\n', stderr);
        return 1;
    }
}
