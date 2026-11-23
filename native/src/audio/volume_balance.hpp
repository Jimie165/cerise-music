#pragma once
#include <memory>
#include <optional>
#include <span>
#include <stop_token>
#include <string>

namespace cerise {
struct Loudness {
    // Integrated EBU R128 loudness (LUFS) and linear sample peak; a zero peak is unknown.
    double lufs = 0, peak = 0;
    // False for the library's typical loudness, used until a track has been measured.
    bool measured = true;
};
// Close to Apple Music's Sound Check level.
inline constexpr double loudnessTarget = -16;
// The level native Atmos is delivered at. Its playback can only be turned down, so with Dolby
// Atmos on, PCM playback meets it there and the output device makes up the difference.
inline constexpr double atmosLoudnessTarget = -18;
// Gain that brings a track to the target (LUFS) without driving its peaks into clipping.
float balanceGain(const Loudness& loudness, double target);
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
