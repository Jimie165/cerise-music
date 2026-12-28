#include "audio/audio_timing.hpp"
#include "audio/headphone_buffer.hpp"
#include "audio/mix_bands.hpp"
#include "audio/output_limiter.hpp"
#include "audio/pcm_queue.hpp"
#include "audio/prepared_audio.hpp"
#include <array>
#include <cmath>
#include <cstdio>
#include <limits>
#include <numbers>
#include <stdexcept>
#include <thread>

namespace {
void check(bool condition, const char* message) {
    if (!condition)
        throw std::runtime_error(message);
}
void checkInvalid(const auto& action, const char* message) {
    try {
        action();
    } catch (const cerise::Error& error) {
        check(error.code == "INVALID_INPUT", "mix plan used the wrong error code");
        return;
    }
    throw std::runtime_error(message);
}
void headphoneRateTest(unsigned rate) {
    cerise::HeadphoneBuffer mix(rate, 480);
    std::array<std::array<float, 511>, 8> data{};
    std::array<float*, 8> planes{};
    for (std::size_t c = 0; c < planes.size(); ++c)
        planes[c] = data[c].data();
    std::uint64_t input = 0, output = 0;
    const auto render = [&](float* samples, unsigned frames) {
        for (unsigned i = 0; i < frames; ++i, ++input) {
            const double t = static_cast<double>(input) / rate;
            for (unsigned c = 0; c < 8; ++c)
                samples[i * 8 + c] = 0.05F * static_cast<float>(c + 1);
            // Ultrasonic energy must not alias into the spatial output.
            if (rate >= 96000)
                samples[i * 8] +=
                    static_cast<float>(0.4 * std::sin(2 * std::numbers::pi * 36000 * t));
        }
    };
    for (int block = 0; block < 64; ++block) {
        for (const auto count : {487U, 0U, 1U, 127U, 480U, 511U}) {
            mix.fill(planes, count, render);
            for (unsigned i = 0; i < count; ++i, ++output) {
                if (rate != 48000 && output < 128)
                    continue;
                for (unsigned c = 0; c < 8; ++c)
                    check(std::abs(data[c][i] - 0.05F * static_cast<float>(c + 1)) < 0.001F,
                          "spatial conversion changed channel order, level or alias rejection");
            }
            check(input == output * rate / 48000, "spatial callback drifted from mix clock");
        }
    }
}
void filterKnotsTest() {
    using cerise::Json;
    cerise::MixClock clock;
    const Json knots{{0, 16000, 20, 12000, 360}, {2, 1000, 320, 3000, 40}};
    clock.setFilters(knots, 2);
    const auto halfway = clock.cutoffs(1);
    constexpr std::array expected{4000.0, 80.0, 6000.0, 120.0};
    for (std::size_t i = 0; i < expected.size(); ++i)
        check(std::abs(halfway[i] - expected[i]) < 1e-9, "incorrect log-frequency interpolation");
    check(clock.cutoffs(-1) == std::array{16000.0, 20.0, 12000.0, 360.0} &&
              clock.cutoffs(3) == std::array{1000.0, 320.0, 3000.0, 40.0},
          "filter sweep did not clamp to its endpoints");
    const auto reject = [&](const Json& invalid) {
        checkInvalid([&] { clock.setFilters(invalid, 2); }, "invalid filter sweep accepted");
    };
    reject(Json::array());
    reject(Json::array({knots[0]}));
    reject(Json{{0, 16000, 20}, {2, 1000, 320}});
    auto invalid = knots;
    invalid[0][0] = 0.25;
    reject(invalid);
    invalid = knots;
    invalid[1][0] = 0;
    reject(invalid);
    invalid[1][0] = 1.9;
    reject(invalid);
    invalid = knots;
    for (const Json& cutoff :
         {Json(9), Json(24001), Json("120"), Json(std::numeric_limits<double>::infinity())}) {
        invalid[1][4] = cutoff;
        reject(invalid);
    }
    auto dense = Json::array();
    for (int i = 0; i < 64; ++i)
        dense.push_back({2.0 * i / 63, 24000, 10, 24000, 10});
    clock.setFilters(dense, 2);
    check(clock.filterKnots.size() == 64, "filter sweep rejected 64 knots");
    dense.push_back({2.1, 24000, 10, 24000, 10});
    reject(dense);
}
void clockSpeedTest() {
    using cerise::Json;
    for (const double rate : {0.78, 1.28})
        check(std::abs(cerise::MixClock::parse(Json{{0, 0}, {1, rate}}).source(1) - rate) < 1e-9,
              "mix clock rejected the new speed limit");
    for (const double rate : {0.77, 1.29})
        checkInvalid([rate] { cerise::MixClock::parse(Json{{0, 0}, {1, rate}}); },
                     "mix clock accepted an out-of-bounds speed");
}
void flatBandsTest() {
    using cerise::Json;
    cerise::MixClock clock;
    Json knots{{0, 1, 1, 1, 0, 0, 0}, {1, 0.4, 0.4, 0.4, 0.6, 0.6, 0.6}, {2, 0, 0, 0, 1, 1, 1}};
    clock.setBands(knots, 2);
    check(clock.flatBands, "uniform per-deck gains should bypass crossovers");
    knots[1][2] = 0.3;
    clock.setBands(knots, 2);
    check(!clock.flatBands, "unequal gains on A should use crossovers");
    knots[1][2] = 0.4;
    knots[1][6] = 0.7;
    clock.setBands(knots, 2);
    check(!clock.flatBands, "unequal gains on B should use crossovers");
    clock.setBands(Json::array(), 2);
    check(!clock.flatBands, "an implicit envelope should use crossovers");
}
void reverbOutConfigTest() {
    using cerise::Json;
    cerise::MixClock clock;
    const Json valid{
        {"start", 0.1}, {"send_end", 0.4}, {"dry_cut", 0.8}, {"decay", 4.0}, {"wet", 0.5}};
    clock.setReverbOut(valid, 1);
    const auto& config = clock.reverbOut;
    check(config && config->start == 0.1 && config->sendEnd == 0.4 && config->dryCut == 0.8 &&
              config->decay == 4.0 && config->wet == 0.5,
          "reverb configuration was not parsed");
    auto noDryCut = valid;
    noDryCut["dry_cut"] = 1;
    clock.setReverbOut(noDryCut, 1);
    clock.setReverbOut(nullptr, 1);
    check(!config, "null should disable reverb");
    const auto reject = [&](const Json& invalid) {
        checkInvalid([&] { clock.setReverbOut(invalid, 1); },
                     "invalid reverb configuration accepted");
    };
    reject(Json::array());
    auto missing = valid;
    missing.erase("wet");
    reject(missing);
    for (const auto& [key, value] :
         Json{{"start", -0.1}, {"send_end", 0.1}, {"dry_cut", 0.3}, {"decay", 8.1}, {"wet", 0.01}}
             .items()) {
        auto invalid = valid;
        invalid[key] = value;
        reject(invalid);
    }
    auto invalid = valid;
    invalid["dry_cut"] = 1.1;
    reject(invalid);
    invalid = valid;
    invalid["wet"] = std::numeric_limits<double>::quiet_NaN();
    reject(invalid);
}
void sweepFilterTest(unsigned rate) {
    for (const bool high : {false, true}) {
        cerise::SweepFilter filter(high);
        filter.setCutoff(1000, rate);
        const auto measure = [&](double frequency) {
            filter.reset();
            double inputEnergy = 0, outputEnergy = 0;
            for (unsigned i = 0; i < rate / 5; ++i) {
                const auto input =
                    static_cast<float>(std::sin(2 * std::numbers::pi * frequency * i / rate));
                const auto output = filter.process(input, 0);
                check(std::isfinite(output), "sweep filter produced a non-finite sample");
                check(filter.process(0, 1) == 0, "sweep filter leaked between channels");
                if (i >= rate / 10) {
                    inputEnergy += input * input;
                    outputEnergy += output * output;
                }
            }
            return std::sqrt(outputEnergy / inputEnergy);
        };
        const auto pass = measure(high ? 4000 : 250);
        const auto stop = measure(high ? 250 : 4000);
        const auto octave = measure(high ? 125 : 8000) / stop;
        check(pass > 0.95 && pass < 1.1, "sweep filter attenuated its passband");
        check(stop > 0.04 && stop < 0.08 && octave > 0.18 && octave < 0.30,
              "sweep filter should roll off at 12 dB per octave");
    }
}
void reverbOutTest(unsigned rate) {
    cerise::ReverbOutEffect effect;
    effect.configure(rate);
    const cerise::ReverbOut config{0.1, 0.3, 0.4, 2.0, 0.5};
    constexpr double duration = 1.2;
    check(effect.process(0.3F, -0.2F, 0.05, config, duration, rate) == std::array{0.3F, -0.2F},
          "reverb changed the audio before the send started");
    std::array<float, 2> early{}, late{}, output{};
    const auto frames = static_cast<unsigned>(std::lround(duration * rate));
    for (unsigned i = 0; i <= frames; ++i) {
        const auto time = static_cast<double>(i) / rate;
        const auto input = static_cast<float>(0.2 * std::sin(2 * std::numbers::pi * 500 * time));
        output = effect.process(input, 0, time, config, duration, rate);
        for (std::size_t c = 0; c < output.size(); ++c) {
            check(std::isfinite(output[c]), "reverb produced a non-finite sample");
            if (time >= 0.45 && time < 0.6)
                early[c] = std::max(early[c], std::abs(output[c]));
            if (time >= 0.85 && time < 1.0)
                late[c] = std::max(late[c], std::abs(output[c]));
        }
        if (i == frames - 1)
            check(std::abs(output[0]) < 1e-6F && std::abs(output[1]) < 1e-6F,
                  "reverb tail did not fade smoothly");
    }
    for (std::size_t c = 0; c < output.size(); ++c)
        check(early[c] > 0.001F && late[c] > 0 && late[c] < early[c] * 0.5F,
              "reverb did not produce a decaying stereo tail after the dry cut");
    check(output == std::array{0.0F, 0.0F}, "reverb tail did not fade to zero");
    effect.reset();
    check(effect.process(0.3F, -0.2F, 0.5, config, duration, rate) == std::array{0.0F, 0.0F},
          "reverb retained a previous tail or passed dry audio after the cut");
}
void echoOutTest(unsigned rate) {
    cerise::EchoOutEffect echo;
    echo.configure(rate);
    const cerise::EchoOut config{0.1, 0.25, 0.2 + 0.5 / rate, 0.55};
    constexpr double duration = 0.6;
    const auto measure = [&](double frequency) {
        echo.reset();
        check(echo.process(0.3F, 0, 0.05, config, duration, rate) == 0.3F,
              "echo changed the audio before the send started");
        std::array<float, 2> peaks{};
        float previous = 0;
        const auto frames = static_cast<unsigned>(std::lround(duration * rate));
        for (unsigned i = 0; i <= frames; ++i) {
            const auto time = static_cast<double>(i) / rate;
            const auto window = std::clamp(std::min(time - 0.17, 0.22 - time) / 0.005, 0.0, 1.0);
            const auto input = static_cast<float>(
                0.2 * window * std::sin(2 * std::numbers::pi * frequency * time));
            const auto sample = echo.process(input, 0, time, config, duration, rate);
            check(std::isfinite(sample) && std::abs(sample) <= 0.21F, "echo output spiked");
            check(echo.process(0, 1, time, config, duration, rate) == 0, "echo leaked channels");
            if (time > config.cut)
                check(std::abs(sample - previous) < 0.03F, "echo created a waveform step");
            if (time > config.cut && time < 0.369)
                check(sample == 0, "echo arrived before the delay");
            if (time >= 0.38 && time <= 0.42)
                peaks[0] = std::max(peaks[0], std::abs(sample));
            if (time >= 0.58 && time <= 0.59)
                peaks[1] = std::max(peaks[1], std::abs(sample));
            previous = sample;
        }
        check(std::abs(previous) < 1e-6F, "echo tail did not fade to zero");
        return peaks;
    };
    const auto mid = measure(1000);
    check(mid[0] > 0.08F && mid[1] > 0.0005F && mid[1] < mid[0] * 0.1F,
          "echo did not repeat and decay");
    check(measure(40)[0] < mid[0] * 0.15F, "echo failed to attenuate bass");
    check(measure(12000)[0] < mid[0] * 0.2F, "echo failed to attenuate highs");
    echo.reset();
    check(echo.process(0, 0, 0.4, config, duration, rate) == 0, "echo retained an old plan");
}
void queueTest() {
    cerise::PcmQueue queue;
    queue.setSampleRate(192000);
    constexpr std::uint32_t total = 6000000;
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
            constexpr std::array<ma_uint32, 4> budgets{192000 * 2, 192000 * 13, 4096, 192000 * 3};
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
    check(std::abs(cerise::audioRampStep(44100) - 1.0F / 441) < 0.0000001F,
          "ramp duration must be ten milliseconds");
}
void overloadTest(unsigned rate) {
    Limiter limiter;
    limiter.setSampleRate(rate);
    constexpr std::size_t count = 100000;
    std::array<float, count> input{};
    std::uint32_t random = 7;
    for (std::size_t i = 0; i < count; ++i) {
        random = random * 1664525U + 1013904223U;
        input[i] = 0.2F + static_cast<float>(random % 3800) / 1000;
    }
    input[0] = 4; // The first peak must be anticipated during priming too.
    float previousGain = 1;
    for (std::size_t i = 0; i < count + limiter.latency; ++i) {
        const auto output = limiter.process(
            i < count ? Limiter::Frame{{input[i], -input[i] / 2}, {true}} : Limiter::Frame{});
        if (!output.tag.current)
            continue;
        const auto gain = output.samples[0] / input[i - limiter.latency];
        check(std::abs(output.samples[0]) <= 1.0F, "dense/startup peaks exceeded full scale");
        check(output.samples[1] == -output.samples[0] / 2, "dense peaks changed stereo image");
        if (i > limiter.latency)
            check(previousGain - gain <= 1.0F / static_cast<float>(limiter.latency) + 0.00001F,
                  "dense peaks caused an instantaneous attack");
        previousGain = gain;
    }
    check(limiter.pending() == 0, "dense peak tail failed to drain");
}
void limiterTest(float volume, unsigned rate, float ceiling = 1.0F) {
    Limiter limiter;
    limiter.setSampleRate(rate);
    constexpr std::size_t count = 8192, peak = 1024;
    std::size_t outputCount = 0;
    float previousGain = 1;
    for (std::size_t i = 0; i < count + limiter.latency; ++i) {
        const float input = i == peak ? 1.8F : 0.4F;
        const auto output = limiter.process(
            i < count ? Limiter::Frame{{input * volume, input * volume * 0.5F}, {true}}
                      : Limiter::Frame{},
            ceiling);
        if (!output.tag.current) {
            check(i < limiter.latency, "lookahead dropped an audio frame");
            continue;
        }
        check(outputCount == i - limiter.latency, "lookahead latency changed");
        check(std::abs(output.samples[0]) <= ceiling, "lookahead failed to limit a peak");
        check(std::abs(output.samples[1] - output.samples[0] * 0.5F) < 0.000001F,
              "limiter changed stereo image");
        const float original = (outputCount == peak ? 1.8F : 0.4F) * volume;
        const float gain = output.samples[0] / original;
        if (volume < 1)
            check(std::abs(output.samples[0] - original) < 0.000001F,
                  "low-volume audio was compressed");
        check(previousGain - gain <= 1.0F / static_cast<float>(limiter.latency) + 0.00001F,
              "limiter attacked instantaneously");
        check(gain - previousGain <= 1.0F / (static_cast<float>(rate) * 0.005F) + 0.00001F,
              "transient release jumped");
        if (volume == 1 && outputCount == peak - limiter.latency / 2)
            check(gain < 0.9F, "limiter did not anticipate the peak");
        previousGain = gain;
        ++outputCount;
    }
    check(outputCount == count && limiter.pending() == 0, "EOF flush lost the tail");
    for (std::size_t i = 0; i < 100; ++i)
        limiter.process({{0.5F, 0.5F}, {true}});
    unsigned released = 0;
    limiter.reset([&](Tag) { ++released; });
    check(released == 100 && limiter.pending() == 0, "seek/reset left stale audio");
    for (std::size_t i = 0; i < limiter.latency + 1; ++i) {
        const auto frame = limiter.process({});
        check(!frame.tag.current && frame.samples[0] == 0 && frame.samples[1] == 0,
              "reset leaked stale samples");
    }
}
void limiterReleaseTest(unsigned rate) {
    Limiter limiter;
    limiter.setSampleRate(rate);
    constexpr float ceiling = 0.94406F;
    const std::size_t spikeStart = rate / 100, spikeEnd = spikeStart + rate * 2 / 1000;
    const std::size_t sustainedStart = rate * 3 / 100, sustainedEnd = sustainedStart + rate / 10;
    const auto input = [&](std::size_t i) {
        const bool overloaded =
            (i >= spikeStart && i < spikeEnd) || (i >= sustainedStart && i < sustainedEnd);
        const float amplitude = overloaded ? 1.8F : 0.90F * ceiling;
        return i % 2 == 0 ? amplitude : -amplitude * (overloaded ? 1.0F : 0.5F);
    };
    for (std::size_t i = 0; i < sustainedEnd + rate * 6 / 100 + limiter.latency; ++i) {
        const auto original = input(i);
        const auto output = limiter.process({{original, -original / 2}, {true}}, ceiling);
        if (i < limiter.latency)
            continue;
        const auto frame = i - limiter.latency;
        const auto expected = input(frame);
        check(std::abs(output.samples[0]) <= ceiling && std::abs(output.samples[1]) <= ceiling,
              "transient or sustained overload exceeded the ceiling");
        if (frame + limiter.latency < spikeStart ||
            (frame >= spikeEnd + limiter.latency && frame + limiter.latency < sustainedStart) ||
            frame >= sustainedEnd + rate / 20)
            check(output.samples[0] == expected && output.samples[1] == -expected / 2,
                  "normal samples must pass through unchanged after recovery");
        if (frame == sustainedEnd + limiter.latency)
            check(std::abs(output.samples[0]) < std::abs(expected) * 0.9F,
                  "sustained overload released at the transient rate");
    }
}
void surroundLimiterTest() {
    Limiter limiter;
    limiter.setSampleRate(48000);
    for (std::size_t i = 0; i < 2 * limiter.latency; ++i) {
        const auto frame = limiter.process({{0.5F, 0, 0, 0, 0, 0, 0, -2.0F}, {true}}, 1, 8);
        if (i >= limiter.latency) {
            check(std::abs(frame.samples[7]) <= 1 && frame.samples[7] < 0,
                  "side speaker exceeded the limiter ceiling");
            check(frame.samples[0] == -frame.samples[7] / 4,
                  "surround limiter lost the front-to-side level ratio");
        }
    }
}
void decoderTest(const std::string& input) {
    // Like a queued JOC track, the decoder is open but unread when the endpoint changes.
    for (const int rate : {48000, 96000}) {
        cerise::AudioDecoder fallback(input, rate == 48000 ? 96000 : 48000);
        fallback.setOutputFormat(rate, 2);
        std::size_t frames = 0;
        for (auto pcm = fallback.read(); !pcm.empty(); pcm = fallback.read())
            frames += pcm.size() / fallback.outputChannels();
        check(frames == static_cast<std::size_t>(rate), "queued fallback retained the old rate");
    }
    for (const int rate : {44100, 48000, 96000, 192000}) {
        cerise::AudioDecoder decoder(input, rate);
        std::size_t frames = 0;
        for (auto pcm = decoder.read(); !pcm.empty(); pcm = decoder.read())
            frames += pcm.size() / 2;
        check(frames == static_cast<std::size_t>(rate),
              "decoder did not output at the requested rate");
        decoder.seek(0.25);
        frames = 0;
        for (auto pcm = decoder.read(); !pcm.empty(); pcm = decoder.read())
            frames += pcm.size() / 2;
        // Seeking discards the converter's sub-millisecond filter delay.
        check(std::abs(static_cast<double>(frames) - rate * 0.75) < rate * 0.001,
              "seek used the wrong output rate");
    }
    cerise::PreparedAudio prepared;
    prepared.prepare(input, 44100);
    prepared.prepare(input, 192000);
    std::unique_ptr<cerise::PreparedAudio::Ready> ready;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!(ready = prepared.take(input)) && std::chrono::steady_clock::now() < deadline)
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    check(ready != nullptr, "preparation did not finish after a rate change");
    auto frames = ready->pcm.size() / 2;
    for (auto pcm = ready->decoder->read(); !pcm.empty(); pcm = ready->decoder->read())
        frames += pcm.size() / 2;
    check(frames == 192000, "preparation retained PCM from the old rate");
}
} // namespace
int main(int argc, char* const* argv) {
    try {
        for (int i = 1; i < argc; ++i)
            decoderTest(argv[i]);
        queueTest();
        surroundLimiterTest();
        progressTimeoutTest();
        filterKnotsTest();
        clockSpeedTest();
        flatBandsTest();
        reverbOutConfigTest();
        for (const unsigned rate : {44100U, 48000U, 96000U, 192000U}) {
            headphoneRateTest(rate);
            sweepFilterTest(rate);
            reverbOutTest(rate);
            echoOutTest(rate);
            limiterTest(1, rate);
            limiterTest(0.3F, rate);
            limiterTest(1, rate, 0.841395F);
            overloadTest(rate);
            limiterReleaseTest(rate);
        }
        std::puts("PCM growth/wrap and lookahead tests passed");
    } catch (const std::exception& error) {
        std::fputs(error.what(), stderr);
        std::fputc('\n', stderr);
        return 1;
    }
}
