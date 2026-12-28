#include "audio/tempo_processor.hpp"
#include "core/ffmpeg.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <format>
#include <stdexcept>
extern "C" {
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavfilter/buffersrc.h>
}
namespace cerise {
void TempoProcessor::GraphCloser::operator()(AVFilterGraph* graph) const noexcept {
    avfilter_graph_free(&graph);
}
TempoProcessor::TempoProcessor(int rate, unsigned channels)
    : graph_(avfilter_graph_alloc()), frame_(av_frame_alloc()), rate_(rate), channels_(channels) {
    if (!graph_ || !frame_)
        throw std::bad_alloc();
    avChecked(avfilter_graph_create_filter(
        &input_, avfilter_get_by_name("abuffer"), "source",
        std::format("sample_rate={}:sample_fmt=flt:channel_layout={}c:time_base=1/{}", rate,
                    channels, rate)
            .c_str(),
        nullptr, graph_.get()));
    avChecked(avfilter_graph_create_filter(
        &tempo_, avfilter_get_by_name("rubberband"), "tempo",
        "tempo=1:pitch=1:window=standard:transients=crisp:channels=together", nullptr,
        graph_.get()));
    AVFilterContext* format = nullptr;
    avChecked(avfilter_graph_create_filter(&format, avfilter_get_by_name("aformat"), "format",
                                           "sample_fmts=flt", nullptr, graph_.get()));
    avChecked(avfilter_graph_create_filter(&output_, avfilter_get_by_name("abuffersink"), "sink",
                                           nullptr, nullptr, graph_.get()));
    avChecked(avfilter_link(input_, 0, tempo_, 0));
    avChecked(avfilter_link(tempo_, 0, format, 0));
    avChecked(avfilter_link(format, 0, output_, 0));
    avChecked(avfilter_graph_config(graph_.get(), nullptr));
}
void TempoProcessor::push(std::span<const float> samples, double speed) {
    if (!stretched_ && std::abs(speed - 1) > 1e-7 && emitted_)
        transitionLength_ = static_cast<std::size_t>(rate_ / 100) * channels_;
    stretched_ = stretched_ || std::abs(speed - 1) > 1e-7;
    if (!stretched_)
        nativeSamples_.append_range(samples);
    if (transitionSamples_.size() < transitionLength_) {
        const auto count = std::min(samples.size(), transitionLength_ - transitionSamples_.size());
        transitionSamples_.append_range(samples.first(count));
    }
    if (std::abs(speed - lastRate_) > 1e-7) {
        avChecked(avfilter_process_command(tempo_, "tempo", std::format("{:.12f}", speed).c_str(),
                                           nullptr, 0, 0));
        lastRate_ = speed;
    }
    av_frame_unref(frame_.get());
    frame_->format = AV_SAMPLE_FMT_FLT;
    frame_->sample_rate = rate_;
    frame_->nb_samples = static_cast<int>(samples.size() / channels_);
    av_channel_layout_default(&frame_->ch_layout, static_cast<int>(channels_));
    frame_->pts = frames_;
    avChecked(av_frame_get_buffer(frame_.get(), 0));
    std::memcpy(frame_->data[0], samples.data(), samples.size_bytes());
    avChecked(av_buffersrc_add_frame_flags(input_, frame_.get(), 0));
    frames_ += static_cast<std::int64_t>(samples.size() / channels_);
}
void TempoProcessor::finish() { avChecked(av_buffersrc_add_frame_flags(input_, nullptr, 0)); }
std::vector<float> TempoProcessor::returnToNative(std::span<const float> samples,
                                                  std::optional<std::size_t> remainingFrames) {
    // Feed the first native block to both paths so the join covers the same source audio.
    push(samples, 1);
    finish();
    auto result = pull();
    // The flush may emit extra frames beyond the source clock's native-speed join.
    // Keep the continuous prefix, then use the first native block as the crossfade.
    if (remainingFrames)
        result.resize(std::min(result.size(), *remainingFrames * channels_ + samples.size()));
    const auto count = std::min(result.size(), samples.size());
    const auto start = result.size() - count;
    for (std::size_t i = 0; i < count; ++i) {
        const auto wet =
            1 - static_cast<float>(i / channels_ + 1) / static_cast<float>(count / channels_);
        result[start + i] = result[start + i] * wet + samples[i] * (1 - wet);
    }
    result.append_range(samples.subspan(count));
    return result;
}
std::vector<float> TempoProcessor::pull() {
    std::vector<float> result;
    result.swap(nativeSamples_);
    const auto nativeEnd = emitted_ + result.size();
    while (true) {
        av_frame_unref(frame_.get());
        const auto status = av_buffersink_get_frame(output_, frame_.get());
        if (status == AVERROR(EAGAIN) || status == AVERROR_EOF)
            break;
        avChecked(status);
        const auto count = static_cast<std::size_t>(frame_->nb_samples) * channels_;
        // Prime the graph while unity playback remains sample-exact. On the first tempo
        // change discard graph output already delivered through the native path.
        const auto skip = std::min(count, nativeEnd > processed_ ? nativeEnd - processed_ : 0);
        if (stretched_ && skip < count) {
            const auto before = result.size();
            result.resize(before + count - skip);
            std::memcpy(result.data() + before, frame_->data[0] + skip * sizeof(float),
                        (count - skip) * sizeof(float));
            // The primed processor can have a different phase from the exact native path.
            // Join them over 10 ms instead of exposing a waveform step at the first rate change.
            for (std::size_t i = before;
                 i < result.size() && transitionAt_ < transitionSamples_.size();
                 ++i, ++transitionAt_) {
                const auto p = static_cast<float>(transitionAt_ / channels_ + 1) /
                               static_cast<float>(transitionLength_ / channels_);
                result[i] = transitionSamples_[transitionAt_] * (1 - p) + result[i] * p;
            }
        }
        processed_ += count;
    }
    emitted_ += result.size();
    return result;
}
} // namespace cerise
