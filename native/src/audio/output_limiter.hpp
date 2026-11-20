#pragma once
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <vector>
namespace cerise {
// Five milliseconds of lookahead, with a shared stereo gain envelope.
template <class Tag> class OutputLimiter {
  public:
    std::size_t latency = 0;
    struct Frame {
        float left = 0, right = 0;
        Tag tag{};
    };

  private:
    std::vector<Frame> frames_;
    struct Peak {
        std::uint64_t position = 0;
        float required = 1;
    };
    std::vector<Peak> minima_;
    std::size_t size = 0;
    double releaseStep_ = 0;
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
    }
    unsigned pending() const { return pending_.load(); }
    Frame process(Frame input, float ceiling = 1.0F) noexcept {
        frames_[write_] = input;
        if (input.tag.current)
            pending_.fetch_add(1);
        const float required =
            ceiling / std::max({ceiling, std::abs(input.left), std::abs(input.right)});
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
        if (target < gain_) {
            attackStep_ = std::max(attackStep_, (gain_ - target) / static_cast<double>(latency));
            gain_ = std::max(target, gain_ - attackStep_);
        } else {
            attackStep_ = 0;
            gain_ = std::min(target, gain_ + releaseStep_);
        }
        if (primed_ < latency) {
            ++primed_;
            return {};
        }
        auto output = frames_[write_];
        output.left *= static_cast<float>(gain_);
        output.right *= static_cast<float>(gain_);
        if (output.tag.current)
            pending_.fetch_sub(1);
        frames_[write_].tag = {};
        return output;
    }
    template <class Release> void reset(Release release) {
        for (auto& frame : frames_) {
            if (frame.tag.current)
                release(frame.tag);
            frame = {};
        }
        write_ = primed_ = head_ = count_ = 0;
        position_ = 0;
        attackStep_ = 0;
        gain_ = 1;
        pending_.store(0);
    }
};
} // namespace cerise
