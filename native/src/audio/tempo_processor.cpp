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
TempoProcessor::TempoProcessor(int rate) : rate_(rate) {
    graph_ = avfilter_graph_alloc();
    frame_ = av_frame_alloc();
    if (!graph_ || !frame_) {
        avfilter_graph_free(&graph_);
        av_frame_free(&frame_);
        throw std::bad_alloc();
    }
    try {
        avChecked(avfilter_graph_create_filter(
            &input_, avfilter_get_by_name("abuffer"), "source",
            std::format("sample_rate={}:sample_fmt=flt:channel_layout=stereo:time_base=1/{}", rate,
                        rate)
                .c_str(),
            nullptr, graph_));
        avChecked(avfilter_graph_create_filter(&tempo_, avfilter_get_by_name("rubberband"), "tempo",
                                               "tempo=1:pitch=1:window=long:channels=together",
                                               nullptr, graph_));
        AVFilterContext* format = nullptr;
        avChecked(avfilter_graph_create_filter(&format, avfilter_get_by_name("aformat"), "format",
                                               "sample_fmts=flt", nullptr, graph_));
        avChecked(avfilter_graph_create_filter(&output_, avfilter_get_by_name("abuffersink"),
                                               "sink", nullptr, nullptr, graph_));
        avChecked(avfilter_link(input_, 0, tempo_, 0));
        avChecked(avfilter_link(tempo_, 0, format, 0));
        avChecked(avfilter_link(format, 0, output_, 0));
        avChecked(avfilter_graph_config(graph_, nullptr));
    } catch (...) {
        avfilter_graph_free(&graph_);
        av_frame_free(&frame_);
        throw;
    }
}
TempoProcessor::~TempoProcessor() {
    avfilter_graph_free(&graph_);
    av_frame_free(&frame_);
}
void TempoProcessor::push(std::span<const float> samples, double speed) {
    if (!stretched_ && std::abs(speed - 1) > 1e-7 && emitted_)
        transitionLength_ = static_cast<std::size_t>(rate_ / 100) * 2;
    stretched_ = stretched_ || std::abs(speed - 1) > 1e-7;
    if (!stretched_)
        nativeSamples_.insert(nativeSamples_.end(), samples.begin(), samples.end());
    if (transitionSamples_.size() < transitionLength_) {
        const auto count = std::min(samples.size(), transitionLength_ - transitionSamples_.size());
        const auto prefix = samples.first(count);
        transitionSamples_.insert(transitionSamples_.end(), prefix.begin(), prefix.end());
    }
    if (std::abs(speed - lastRate_) > 1e-7) {
        avChecked(avfilter_process_command(tempo_, "tempo", std::format("{:.12f}", speed).c_str(),
                                           nullptr, 0, 0));
        lastRate_ = speed;
    }
    av_frame_unref(frame_);
    frame_->format = AV_SAMPLE_FMT_FLT;
    frame_->sample_rate = rate_;
    frame_->nb_samples = static_cast<int>(samples.size() / 2);
    frame_->ch_layout = AV_CHANNEL_LAYOUT_STEREO;
    frame_->pts = frames_;
    avChecked(av_frame_get_buffer(frame_, 0));
    std::memcpy(frame_->data[0], samples.data(), samples.size_bytes());
    avChecked(av_buffersrc_add_frame_flags(input_, frame_, 0));
    frames_ += static_cast<std::int64_t>(samples.size() / 2);
}
void TempoProcessor::finish() { avChecked(av_buffersrc_add_frame_flags(input_, nullptr, 0)); }
std::vector<float> TempoProcessor::returnToNative(std::span<const float> samples) {
    // Feed the first native block to both paths so the join covers the same source audio.
    push(samples, 1);
    finish();
    auto result = pull();
    const auto count = std::min(result.size(), samples.size());
    const auto start = result.size() - count;
    for (std::size_t i = 0; i < count; ++i) {
        const auto wet = 1 - static_cast<float>(i / 2 + 1) / static_cast<float>(count / 2);
        result[start + i] = result[start + i] * wet + samples[i] * (1 - wet);
    }
    result.insert(result.end(), samples.begin() + static_cast<std::ptrdiff_t>(count),
                  samples.end());
    return result;
}
std::vector<float> TempoProcessor::pull() {
    std::vector<float> result;
    result.swap(nativeSamples_);
    const auto nativeEnd = emitted_ + result.size();
    while (true) {
        av_frame_unref(frame_);
        const auto status = av_buffersink_get_frame(output_, frame_);
        if (status == AVERROR(EAGAIN) || status == AVERROR_EOF)
            break;
        avChecked(status);
        const auto count = static_cast<std::size_t>(frame_->nb_samples) * 2;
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
                const auto p = static_cast<float>(transitionAt_ / 2 + 1) /
                               static_cast<float>(transitionLength_ / 2);
                result[i] = transitionSamples_[transitionAt_] * (1 - p) + result[i] * p;
            }
        }
        processed_ += count;
    }
    emitted_ += result.size();
    return result;
}
} // namespace cerise
