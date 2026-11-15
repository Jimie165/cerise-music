#pragma once
#include <array>
#include <cmath>
#include <numbers>
namespace cerise {
class MixBands {
    struct Lowpass {
        double b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
        std::array<double, 2> z1{}, z2{};
        void configure(double frequency, double rate) {
            const auto omega = 2 * std::numbers::pi * frequency / rate;
            const auto cosine = std::cos(omega), alpha = std::sin(omega) / std::sqrt(2.0);
            b0 = (1 - cosine) / 2 / (1 + alpha);
            b1 = 2 * b0;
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
    } low_, body_;

  public:
    void configure(unsigned rate) {
        low_.configure(180, rate);
        body_.configure(2000, rate);
    }
    float process(float value, std::size_t channel, double lowGain, double midGain,
                  double highGain) noexcept {
        const auto low = low_.process(value, channel), body = body_.process(value, channel);
        return static_cast<float>(low * lowGain + (body - low) * midGain +
                                  (value - body) * highGain);
    }
};
} // namespace cerise
