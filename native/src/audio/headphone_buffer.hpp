#pragma once
#include "core/ffmpeg.hpp"
#include <algorithm>
#include <array>
#include <cstdint>
#include <span>
#include <stdexcept>
#include <vector>
extern "C" {
#include <libswresample/swresample.h>
}

namespace cerise {
// Keep both decks, their clocks and the limiter at the device mix rate.
// Only the final 7.1 bed crosses into the Windows spatial renderer's clock.
class HeadphoneBuffer {
    struct Closer {
        void operator()(SwrContext* context) const noexcept { swr_free(&context); }
    };
    std::unique_ptr<SwrContext, Closer> converter_;
    std::vector<float> input_, output_;
    unsigned mixRate_, capacity_, remainder_ = 0;
    static constexpr unsigned channels = 8;
    void convert(unsigned frames, unsigned count) {
        const std::array source{
            static_cast<const std::uint8_t*>(static_cast<const void*>(input_.data()))};
        const std::array target{static_cast<std::uint8_t*>(static_cast<void*>(output_.data()))};
        const auto written = swr_convert(converter_.get(), target.data(), static_cast<int>(count),
                                         source.data(), static_cast<int>(frames));
        avChecked(written);
        if (static_cast<unsigned>(written) != count)
            throw std::runtime_error("Incomplete spatial audio buffer");
    }

  public:
    static constexpr unsigned outputRate = 48000;
    HeadphoneBuffer(unsigned mixRate, unsigned capacity) : mixRate_(mixRate), capacity_(capacity) {
        if (mixRate == outputRate) {
            input_.resize(capacity * channels);
            return;
        }
        constexpr AVChannelLayout layout = AV_CHANNEL_LAYOUT_7POINT1;
        avChecked(swr_alloc_set_opts2(std::out_ptr(converter_), &layout, AV_SAMPLE_FMT_FLT,
                                      outputRate, &layout, AV_SAMPLE_FMT_FLT,
                                      static_cast<int>(mixRate), 0, nullptr));
        avChecked(swr_init(converter_.get()));
        // Warm up with silence before Start. Leave a filter length in the converter
        // so even a short first callback can return exactly the requested frames.
        const auto count = std::max(capacity, 128U);
        const auto frames =
            static_cast<unsigned>(av_rescale_rnd(count, mixRate, outputRate, AV_ROUND_UP)) +
            32U * std::max(1U, (mixRate + outputRate - 1) / outputRate);
        input_.resize(frames * channels);
        output_.resize(count * channels);
        convert(frames, count);
    }

    // The first update can exceed GetMaxFrameCount (487 vs 480 at 96 kHz).
    // Split it without resizing scratch storage on the render thread.
    void fill(const std::array<float*, channels>& planes, unsigned count, const auto& callback) {
        for (unsigned offset = 0; offset < count;) {
            const auto n = std::min(count - offset, capacity_);
            const auto samples = render(n, callback);
            for (std::size_t i = 0; i < n; ++i)
                for (std::size_t c = 0; c < channels; ++c)
                    planes[c][offset + i] = samples[i * channels + c];
            offset += n;
        }
    }

  private:
    std::span<const float> render(unsigned count, const auto& callback) {
        if (!converter_) {
            callback(input_.data(), count);
            return {input_.data(), count * channels};
        }
        // Carry the fractional frame across callbacks (e.g. 44.1 kHz).
        const auto total = static_cast<std::uint64_t>(count) * mixRate_ + remainder_;
        const auto frames = static_cast<unsigned>(total / outputRate);
        remainder_ = static_cast<unsigned>(total % outputRate);
        if (frames)
            callback(input_.data(), frames);
        convert(frames, count);
        auto result = std::span(output_).first(count * channels);
        for (auto& sample : result)
            sample = std::clamp(sample, -1.0F, 1.0F);
        return result;
    }
};
} // namespace cerise
