#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <vector>
namespace cerise {
// Five milliseconds of lookahead, with a shared multichannel gain envelope.
template <class Tag> class OutputLimiter {
  public:
    std::size_t latency = 0;
    struct Frame {
        std::array<float, 8> samples{};
        Tag tag{};
    };

  private:
    struct DelayedFrame {
        Frame audio;
        float ceiling = 1;
    };
    std::vector<DelayedFrame> frames_;
    struct Peak {
        std::uint64_t position = 0;
        float required = 1;
    };
    std::vector<Peak> minima_;
    std::size_t size = 0;
    double releaseStep_ = 0;
    std::size_t sustainedOverload_ = 0, overloadFrames_ = 0;
    std::size_t write_ = 0, primed_ = 0, head_ = 0, count_ = 0;
    std::uint64_t position_ = 0;
    std::atomic<unsigned> pending_{0};
    double gain_ = 1, attackStep_ = 0;

  public:
    // Reset delayed tags before reconfiguring with the callback stopped.
    void setSampleRate(unsigned rate) {
        latency = rate * 5 / 1000;
        size = latency + 1;
        frames_.resize(size);
        minima_.resize(size);
        releaseStep_ = 1.0 / (rate * 0.05);
        sustainedOverload_ = latency + rate * 2 / 1000 + 1;
    }
    unsigned pending() const { return pending_.load(); }
    Frame process(Frame input, float ceiling = 1.0F, unsigned channels = 2) noexcept {
        frames_[write_] = {input, ceiling};
        if (input.tag.current)
            pending_.fetch_add(1);
        float peak = ceiling;
        for (unsigned c = 0; c < channels; ++c)
            peak = std::max(peak, std::abs(input.samples[c]));
        const float required = ceiling / peak;
        const auto oldest = position_ >= latency ? position_ - latency : 0;
        while (count_ && minima_[head_].position < oldest) {
            head_ = (head_ + 1) % size;
            --count_;
        }
        while (count_ && minima_[(head_ + count_ - 1) % size].required >= required)
            --count_;
        minima_[(head_ + count_) % size] = {position_++, required};
        ++count_;
        write_ = (write_ + 1) % size;
        // Every peak enters L frames before output. A stronger peak may accelerate, but
        // never slow, an attack already needed for an earlier peak. Each deque entry is
        // inserted and removed once, so detection is amortized O(1), including overloads.
        const double target = minima_[head_].required;
        // The detector sees each overload for the lookahead plus the length of the peak.
        // Keep the 50 ms release for sustained or repeated peaks, and use 5 ms for isolated spikes.
        if (target < 1)
            overloadFrames_ = std::min(overloadFrames_ + 1, sustainedOverload_);
        if (target < gain_) {
            attackStep_ = std::max(attackStep_, (gain_ - target) / static_cast<double>(latency));
            gain_ = std::max(target, gain_ - attackStep_);
        } else {
            attackStep_ = 0;
            const double step =
                overloadFrames_ < sustainedOverload_ ? releaseStep_ * 10 : releaseStep_;
            gain_ = std::min(target, gain_ + step);
            if (gain_ == 1)
                overloadFrames_ = 0;
        }
        if (primed_ < latency) {
            ++primed_;
            return {};
        }
        const auto& delayed = frames_[write_];
        auto output = delayed.audio;
        const auto gain = static_cast<float>(gain_);
        // Guard rounding at the ceiling carried by this frame through the delay line.
        for (unsigned c = 0; c < channels; ++c)
            output.samples[c] =
                std::clamp(output.samples[c] * gain, -delayed.ceiling, delayed.ceiling);
        if (output.tag.current)
            pending_.fetch_sub(1);
        frames_[write_].audio.tag = {};
        return output;
    }
    template <class Release> void reset(Release release) {
        for (auto& frame : frames_) {
            if (frame.audio.tag.current)
                release(frame.audio.tag);
            frame = {};
        }
        write_ = primed_ = head_ = count_ = 0;
        position_ = 0;
        overloadFrames_ = 0;
        attackStep_ = 0;
        gain_ = 1;
        pending_.store(0);
    }
};
} // namespace cerise
