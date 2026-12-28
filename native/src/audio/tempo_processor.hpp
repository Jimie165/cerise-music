#pragma once
#include "core/ffmpeg.hpp"
#include <cstdint>
#include <optional>
#include <span>
#include <vector>
struct AVFilterGraph;
struct AVFilterContext;
namespace cerise {
// Owned exclusively by a decoder reader. All allocations and FFTs stay off the device callback.
class TempoProcessor {
    struct GraphCloser {
        void operator()(AVFilterGraph* graph) const noexcept;
    };
    std::unique_ptr<AVFilterGraph, GraphCloser> graph_;
    AVFilterContext* input_ = nullptr;
    AVFilterContext* output_ = nullptr;
    AVFilterContext* tempo_ = nullptr;
    Frame frame_;
    int rate_;
    unsigned channels_;
    std::int64_t frames_ = 0;
    double lastRate_ = 1;
    bool stretched_ = false;
    std::vector<float> nativeSamples_;
    std::size_t emitted_ = 0, processed_ = 0;
    std::vector<float> transitionSamples_;
    std::size_t transitionLength_ = 0, transitionAt_ = 0;

  public:
    explicit TempoProcessor(int rate, unsigned channels = 2);
    TempoProcessor(const TempoProcessor&) = delete;
    TempoProcessor& operator=(const TempoProcessor&) = delete;
    void push(std::span<const float> samples, double speed);
    bool stretched() const noexcept { return stretched_; }
    std::vector<float> returnToNative(std::span<const float> samples,
                                      std::optional<std::size_t> remainingFrames);
    void finish();
    std::vector<float> pull();
};
} // namespace cerise
