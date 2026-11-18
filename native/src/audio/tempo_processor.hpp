#pragma once
#include <cstdint>
#include <span>
#include <vector>
struct AVFilterGraph;
struct AVFilterContext;
struct AVFrame;
namespace cerise {
// Owned exclusively by a decoder reader. All allocations and FFTs stay off the device callback.
class TempoProcessor {
    AVFilterGraph* graph_ = nullptr;
    AVFilterContext* input_ = nullptr;
    AVFilterContext* output_ = nullptr;
    AVFilterContext* tempo_ = nullptr;
    AVFrame* frame_ = nullptr;
    int rate_;
    std::int64_t frames_ = 0;
    double lastRate_ = 1;
    bool stretched_ = false;
    std::vector<float> nativeSamples_;
    std::size_t emitted_ = 0, processed_ = 0;
    std::vector<float> transitionSamples_;
    std::size_t transitionLength_ = 0, transitionAt_ = 0;

  public:
    explicit TempoProcessor(int rate);
    ~TempoProcessor();
    TempoProcessor(const TempoProcessor&) = delete;
    TempoProcessor& operator=(const TempoProcessor&) = delete;
    void push(std::span<const float> samples, double speed);
    bool stretched() const noexcept { return stretched_; }
    std::vector<float> returnToNative(std::span<const float> samples);
    void finish();
    std::vector<float> pull();
};
} // namespace cerise
