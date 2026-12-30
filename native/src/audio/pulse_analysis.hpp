#pragma once
#include <array>
#include <memory>
#include <span>
#include <vector>
extern "C" {
#include <libavutil/tx.h>
}

namespace cerise {
class PulseAnalysis {
  public:
    /// Low, mid and high shares of the power, scaled by loudness, in [0, 1].
    using Report = std::array<float, 3>;
    explicit PulseAnalysis(int sampleRate);
    void push(std::span<const float> samples, std::vector<Report>& reports);
    void reset();

  private:
    struct TransformCloser {
        void operator()(AVTXContext* context) const noexcept { av_tx_uninit(&context); }
    };
    std::unique_ptr<AVTXContext, TransformCloser> context_;
    av_tx_fn transform_ = nullptr;
    std::vector<float> input_;
    std::vector<AVComplexFloat> spectrum_;
    std::size_t filled_ = 0;
    float binHz_;

    [[nodiscard]] Report report();
};
} // namespace cerise
