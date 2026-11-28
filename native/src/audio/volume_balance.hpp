#pragma once
#include <memory>
#include <optional>
#include <span>
#include <stop_token>
#include <string>

namespace cerise {
enum class LoudnessSource { measured, platform, typical };

struct Loudness {
    // Integrated EBU R128 loudness (LUFS) and linear sample peak; a zero peak is unknown.
    double lufs = 0, peak = 0;
    LoudnessSource source = LoudnessSource::measured;
};
// Gain that brings a track to the playback target without driving its peaks into clipping.
float balanceGain(const Loudness& loudness);
// Measures interleaved stereo fed in playback order.
class LoudnessMeter {
    struct State;
    std::unique_ptr<State> state_;

  public:
    explicit LoudnessMeter(int sampleRate);
    ~LoudnessMeter();
    void push(std::span<const float> samples);
    // Null when the input was too short or silent to measure.
    std::optional<Loudness> finish();
};
std::optional<Loudness> measureLoudness(const std::string& input, std::stop_token stop);
} // namespace cerise
