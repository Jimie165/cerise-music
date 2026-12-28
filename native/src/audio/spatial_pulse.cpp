#include "audio/spatial_pulse.hpp"
#include "audio/audio_decoder.hpp"
#include <chrono>
#include <exception>
#include <print>
#include <utility>

namespace cerise {
SpatialPulse::SpatialPulse(std::string input, int sampleRate, double position)
    : input_(std::move(input)), sampleRate_(sampleRate), target_(position),
      thread_([this, position](std::stop_token stop) { run(stop, position); }) {}

void SpatialPulse::follow(double position, std::vector<float>& mono) {
    target_.store(position);
    mono.clear();
    const std::lock_guard lock(mutex_);
    std::swap(mono, mono_);
}

void SpatialPulse::run(std::stop_token stop, double position) {
    try {
        // The stop token interrupts the decoder's I/O, so destruction never waits on a stream.
        AudioDecoder decoder(input_, sampleRate_, stop);
        decoder.seek(position);
        double decoded = position;
        bool ended = false;
        while (!stop.stop_requested()) {
            const auto target = target_.load();
            // Playback jumped (a seek or a repeat): continue from where it is heard now.
            if (target < decoded - 0.5 || target > decoded + 2) {
                decoder.seek(target);
                decoded = target;
                ended = false;
            }
            if (ended || decoded >= target) {
                std::this_thread::sleep_for(std::chrono::milliseconds(10));
                continue;
            }
            const auto samples = decoder.read();
            if (samples.empty()) {
                ended = true;
                continue;
            }
            const auto frames = samples.size() / decoder.outputChannels();
            {
                const std::lock_guard lock(mutex_);
                for (std::size_t i = 0; i < frames; ++i)
                    mono_.push_back((samples[i * 2] + samples[i * 2 + 1]) * 0.5F);
            }
            decoded += static_cast<double>(frames) / sampleRate_;
        }
    } catch (const std::exception& error) {
        if (!stop.stop_requested())
            std::println(stderr, "[audio-pulse] {}", error.what());
    }
}
} // namespace cerise
