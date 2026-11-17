#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
namespace cerise {
// Band gains ordered as {A low, mid, high, B low, mid, high}.
inline std::array<double, 6> mixGains(double time, double duration, double swap, bool leadBeat,
                                      bool leadBody) {
    const auto smooth = [](double value) {
        const auto p = std::clamp(value, 0.0, 1.0);
        return p * p * (3 - 2 * p);
    };
    const auto entry = smooth(time / std::min(1.0, duration * 0.15));
    const auto half = std::min(0.25, duration * 0.05);
    const auto exchange = smooth((time - swap + half) / (2 * half));
    const auto settle = smooth((time - swap) / std::min(2.0, duration * 0.15));
    const auto cut = std::min(1.0, duration * 0.1);
    const auto body = 1 - smooth((time - duration + cut) / cut);
    const auto low = leadBeat ? 0.3 : 0.0, mid = leadBody ? 0.22 : 0.1,
               high = leadBeat ? 0.6 + 0.4 * smooth(time / (0.4 * swap)) : 0.6;
    return {1 - exchange,
            body,
            (1 - 0.9 * settle) * body,
            low * entry + (1 - low) * settle,
            mid * entry + (1 - mid) * exchange,
            high * entry + (1 - high) * exchange};
}
// A 24 dB/oct low- or high-pass whose cutoff may move every sample: two state-variable stages
// (Simper's trapezoidal form), which stay stable and click-free under modulation.
class SweepFilter {
    struct Stage {
        std::array<double, 2> s1{}, s2{};
    };
    std::array<Stage, 2> stages_;
    double a1_ = 1, a2_ = 0, a3_ = 0, k_ = std::numbers::sqrt2;
    bool high_ = false;

  public:
    explicit SweepFilter(bool high) : high_(high) {}
    void reset() noexcept { stages_ = {}; }
    void setCutoff(double frequency, double rate) noexcept {
        const auto g = std::tan(std::numbers::pi * std::clamp(frequency, 10.0, rate * 0.45) / rate);
        a1_ = 1 / (1 + g * (g + k_));
        a2_ = g * a1_;
        a3_ = g * a2_;
    }
    float process(float value, std::size_t channel) noexcept {
        double x = value;
        for (auto& stage : stages_) {
            auto& s1 = stage.s1[channel];
            auto& s2 = stage.s2[channel];
            const auto v3 = x - s2, v1 = a1_ * s1 + a2_ * v3, v2 = s2 + a2_ * s1 + a3_ * v3;
            s1 = 2 * v1 - s1;
            s2 = 2 * v2 - s2;
            x = high_ ? x - k_ * v1 - v2 : v2;
        }
        return static_cast<float>(x);
    }
};
// Linkwitz-Riley crossovers at 180 Hz and 2 kHz; unity gains preserve magnitude.
class MixBands {
    struct Biquad {
        double b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
        std::array<double, 2> z1{}, z2{};
        void configure(double frequency, double rate, bool high) {
            const auto omega = 2 * std::numbers::pi * frequency / rate;
            const auto cosine = std::cos(omega), alpha = std::sin(omega) / std::sqrt(2.0);
            b0 = (high ? 1 + cosine : 1 - cosine) / 2 / (1 + alpha);
            b1 = high ? -2 * b0 : 2 * b0;
            b2 = b0;
            a1 = -2 * cosine / (1 + alpha);
            a2 = (1 - alpha) / (1 + alpha);
            z1 = {};
            z2 = {};
        }
        double process(double value, std::size_t channel) noexcept {
            const auto output = b0 * value + z1[channel];
            z1[channel] = b1 * value - a1 * output + z2[channel];
            z2[channel] = b2 * value - a2 * output;
            return output;
        }
    };
    struct Slope {
        Biquad first, second;
        void configure(double frequency, double rate, bool high) {
            first.configure(frequency, rate, high);
            second.configure(frequency, rate, high);
        }
        double process(double value, std::size_t channel) noexcept {
            return second.process(first.process(value, channel), channel);
        }
    };
    // The low branch also passes the 2 kHz crossover so all three bands stay in phase.
    Slope low_, rest_, lowBelow_, lowAbove_, mid_, high_;

  public:
    void configure(unsigned rate) {
        low_.configure(180, rate, false);
        rest_.configure(180, rate, true);
        lowBelow_.configure(2000, rate, false);
        lowAbove_.configure(2000, rate, true);
        mid_.configure(2000, rate, false);
        high_.configure(2000, rate, true);
    }
    float process(float value, std::size_t channel, double lowGain, double midGain,
                  double highGain) noexcept {
        const auto low = low_.process(value, channel), rest = rest_.process(value, channel);
        return static_cast<float>(
            (lowBelow_.process(low, channel) + lowAbove_.process(low, channel)) * lowGain +
            mid_.process(rest, channel) * midGain + high_.process(rest, channel) * highGain);
    }
};
} // namespace cerise
