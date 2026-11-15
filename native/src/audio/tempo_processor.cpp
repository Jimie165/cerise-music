#include "audio/tempo_processor.hpp"
#include "core/ffmpeg.hpp"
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
std::vector<float> TempoProcessor::pull() {
    std::vector<float> result;
    while (true) {
        av_frame_unref(frame_);
        const auto status = av_buffersink_get_frame(output_, frame_);
        if (status == AVERROR(EAGAIN) || status == AVERROR_EOF)
            break;
        avChecked(status);
        const auto count = static_cast<std::size_t>(frame_->nb_samples) * 2;
        const auto before = result.size();
        result.resize(before + count);
        std::memcpy(result.data() + before, frame_->data[0], count * sizeof(float));
    }
    return result;
}
} // namespace cerise
