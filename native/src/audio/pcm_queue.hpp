#pragma once
#include "audio/audio_decoder.hpp"
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <memory>
#include <miniaudio.h>
#include <vector>
namespace cerise {
// SPSC PCM storage. Only the decoder allocates/reclaims blocks; the callback only borrows them.
class PcmQueue {
    static constexpr std::uint64_t blockFrames = 1024;
    std::vector<std::unique_ptr<float[]>> blocks_;
    std::atomic<std::uint64_t> read_{0}, written_{0};
    std::atomic<ma_uint32> budget_{0};
    unsigned channels_ = 2;
    std::uint64_t reclaimed_ = 0;

  public:
    // Reconfigure only with the producer and consumer stopped.
    void setSampleRate(ma_uint32 rate) {
        reset();
        blocks_.clear();
        blocks_.resize((static_cast<std::uint64_t>(rate) * 14 + blockFrames - 1) / blockFrames);
        budget_.store(rate * 2);
    }
    void setBudget(ma_uint32 frames) { budget_.store(frames); }
    ma_uint32 available() const {
        const auto consumed = read_.load(std::memory_order_acquire);
        return static_cast<ma_uint32>(written_.load(std::memory_order_acquire) - consumed);
    }
    ma_result acquireRead(ma_uint32* count, void** data) {
        const auto position = read_.load(std::memory_order_relaxed);
        *count = std::min(
            {*count, available(), static_cast<ma_uint32>(blockFrames - position % blockFrames)});
        *data = *count ? blocks_[(position / blockFrames) % blocks_.size()].get() +
                             (position % blockFrames) * channels_
                       : nullptr;
        return MA_SUCCESS;
    }
    ma_result commitRead(ma_uint32 count) {
        read_.fetch_add(count, std::memory_order_release);
        return MA_SUCCESS;
    }
    ma_result acquireWrite(ma_uint32* count, void** data) {
        const auto consumed = read_.load(std::memory_order_acquire);
        while (reclaimed_ + blockFrames <= consumed) {
            blocks_[(reclaimed_ / blockFrames) % blocks_.size()].reset();
            reclaimed_ += blockFrames;
        }
        const auto position = written_.load(std::memory_order_relaxed);
        const auto used = position - consumed;
        const auto budget = budget_.load();
        *count = std::min({*count, static_cast<ma_uint32>(used < budget ? budget - used : 0),
                           static_cast<ma_uint32>(blockFrames - position % blockFrames)});
        *data = nullptr;
        if (*count) {
            auto& block = blocks_[(position / blockFrames) % blocks_.size()];
            if (!block)
                block = std::make_unique<float[]>(blockFrames * channels_);
            *data = block.get() + (position % blockFrames) * channels_;
        }
        return MA_SUCCESS;
    }
    ma_result commitWrite(ma_uint32 count) {
        written_.fetch_add(count, std::memory_order_release);
        return MA_SUCCESS;
    }
    void reset(unsigned channels = 2) {
        channels_ = channels;
        for (auto& block : blocks_)
            block.reset();
        read_.store(0);
        written_.store(0);
        reclaimed_ = 0;
    }
};
} // namespace cerise
