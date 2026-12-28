#pragma once
#include "audio/mix_clock.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <numeric>
#include <span>
#include <vector>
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
// A 12 dB/oct low- or high-pass using Simper's trapezoidal SVF for continuous modulation.
class SweepFilter {
    struct Stage {
        std::array<double, 8> s1{}, s2{};
    };
    Stage stage_;
    static constexpr double k_ = std::numbers::sqrt2;
    double a1_ = 1, a2_ = 0, a3_ = 0;
    bool high_ = false;

  public:
    explicit SweepFilter(bool high) : high_(high) {}
    void reset() noexcept { stage_ = {}; }
    void setCutoff(double frequency, double rate) noexcept {
        const auto g = std::tan(std::numbers::pi * std::clamp(frequency, 10.0, rate * 0.45) / rate);
        a1_ = 1 / (1 + g * (g + k_));
        a2_ = g * a1_;
        a3_ = g * a2_;
    }
    float process(float value, std::size_t channel) noexcept {
        auto& s1 = stage_.s1[channel];
        auto& s2 = stage_.s2[channel];
        const auto v3 = value - s2, v1 = a1_ * s1 + a2_ * v3, v2 = s2 + a2_ * s1 + a3_ * v3;
        s1 = 2 * v1 - s1;
        s2 = 2 * v2 - s2;
        return static_cast<float>(high_ ? value - k_ * v1 - v2 : v2);
    }
};
// Linkwitz-Riley crossovers at 180 Hz and 2 kHz; unity gains preserve magnitude.
class MixBands {
    friend class EchoOutEffect;
    struct Biquad {
        double b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
        std::array<double, 8> z1{}, z2{};
        void configure(double frequency, double rate, bool high) {
            const auto omega = 2 * std::numbers::pi * frequency / rate;
            const auto cosine = std::cos(omega), alpha = std::sin(omega) / std::sqrt(2.0);
            b0 = (high ? 1 + cosine : 1 - cosine) / 2 / (1 + alpha);
            b1 = high ? -2 * b0 : 2 * b0;
            b2 = b0;
            a1 = -2 * cosine / (1 + alpha);
            a2 = (1 - alpha) / (1 + alpha);
            reset();
        }
        void reset() noexcept { z1 = z2 = {}; }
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
class EchoOutEffect {
    std::vector<float> delay_;
    std::size_t stride_ = 2;
    std::array<std::size_t, 8> head_{};
    MixBands::Biquad highpass_, lowpass_;

  public:
    void configure(unsigned rate, unsigned channels = 2) {
        stride_ = channels;
        // Include the guard sample needed to interpolate a full second of delay.
        delay_.resize((static_cast<std::size_t>(rate) + 1) * stride_);
        highpass_.configure(250, rate, true);
        lowpass_.configure(std::min(3800.0, rate * 0.45), rate, false);
        reset();
    }
    void reset() noexcept {
        std::ranges::fill(delay_, 0.0F);
        head_ = {};
        highpass_.reset();
        lowpass_.reset();
    }
    float process(float value, std::size_t channel, double time, const EchoOut& cfg,
                  double duration, unsigned rate) noexcept {
        if (time < cfg.start)
            return value;
        const auto smooth = [](double fraction) {
            const auto p = std::clamp(fraction, 0.0, 1.0);
            return p * p * (3 - 2 * p);
        };
        const auto samples = cfg.delay * rate;
        const auto whole = static_cast<std::size_t>(samples);
        auto& head = head_[channel];
        const auto size = delay_.size() / stride_;
        const auto recent = head >= whole ? head - whole : size - (whole - head);
        const auto older = recent ? recent - 1 : size - 1;
        const auto tap =
            std::lerp(delay_[recent * stride_ + channel], delay_[older * stride_ + channel],
                      static_cast<float>(samples - static_cast<double>(whole)));
        const auto afterCut = time - cfg.cut;
        const auto dry = 1 - smooth(afterCut / 0.03);
        // Close the send smoothly just before the cut. Every repeat passes through the band-pass.
        const auto send = smooth((time - cfg.start) / 0.02) * smooth(-afterCut / 0.02);
        delay_[head * stride_ + channel] = static_cast<float>(lowpass_.process(
            highpass_.process(value * send + tap * cfg.feedback, channel), channel));
        if (++head == size)
            head = 0;
        return static_cast<float>(value * dry + 0.5 * tap * smooth((duration - time) / 0.1));
    }
};
class ReverbOutEffect {
    struct DelayLine {
        std::vector<float> samples;
        std::size_t head = 0;
        float damped = 0, gain = 0;
    };
    std::array<DelayLine, 4> lines_;
    float damping_ = 0;
    double decay_ = 0;

    static float clean(float sample) noexcept {
        return std::isfinite(sample) && std::abs(sample) >= 1e-20F ? sample : 0.0F;
    }

  public:
    void configure(unsigned rate) {
        constexpr std::array seconds{0.0297, 0.0371, 0.0433, 0.0539};
        for (std::size_t i = 0; i < lines_.size(); ++i) {
            auto length =
                std::max(std::size_t{64}, static_cast<std::size_t>(std::lround(seconds[i] * rate)));
            const auto previous = std::span{lines_}.first(i);
            while (std::ranges::any_of(previous, [length](const auto& line) {
                return std::gcd(length, line.samples.size()) != 1;
            }))
                ++length;
            lines_[i].samples.resize(length);
        }
        damping_ = static_cast<float>(
            1 - std::exp(-2 * std::numbers::pi * std::min(4500.0, rate * 0.45) / rate));
        reset();
    }
    void reset() noexcept {
        decay_ = 0;
        for (auto& line : lines_) {
            std::ranges::fill(line.samples, 0.0F);
            line.head = 0;
            line.damped = 0;
        }
    }
    std::array<float, 2> process(float left, float right, double time, const ReverbOut& cfg,
                                 double duration, unsigned rate) noexcept {
        if (time < cfg.start)
            return {left, right};
        if (decay_ != cfg.decay) {
            decay_ = cfg.decay;
            for (auto& line : lines_) {
                const auto delay = static_cast<double>(line.samples.size()) / rate;
                line.gain = static_cast<float>(std::min(0.96, std::pow(10.0, -3 * delay / decay_)));
            }
        }
        const auto smooth = [](double fraction) {
            const auto p = std::clamp(fraction, 0.0, 1.0);
            return p * p * (3 - 2 * p);
        };
        auto send = cfg.wet * smooth((time - cfg.start) / (cfg.sendEnd - cfg.start));
        double dry = 1.0;
        if (cfg.dryCut < duration) {
            send *= smooth((cfg.dryCut - time) / 0.04);
            dry = 1 - smooth((time - cfg.dryCut) / 0.04);
        }
        const auto tailFade = smooth((duration - time) / 0.15);
        left = clean(left);
        right = clean(right);
        const auto sendL = static_cast<float>(left * send),
                   sendR = static_cast<float>(right * send);
        const auto tap = [this](std::size_t i) { return lines_[i].samples[lines_[i].head]; };
        const auto y0 = tap(0), y1 = tap(1), y2 = tap(2), y3 = tap(3);
        const std::array feedback{0.5F * (y0 + y1 + y2 + y3), 0.5F * (y0 - y1 + y2 - y3),
                                  0.5F * (y0 + y1 - y2 - y3), 0.5F * (y0 - y1 - y2 + y3)};
        for (std::size_t i = 0; i < lines_.size(); ++i) {
            auto& line = lines_[i];
            line.damped = clean(std::lerp(line.damped, feedback[i], damping_));
            line.samples[line.head] = clean((i % 2 == 0 ? sendL : sendR) + line.gain * line.damped);
            if (++line.head == line.samples.size())
                line.head = 0;
        }
        return {clean(static_cast<float>(left * dry + (y0 + y2) * 0.5 * tailFade)),
                clean(static_cast<float>(right * dry + (y1 + y3) * 0.5 * tailFade))};
    }
};
} // namespace cerise
