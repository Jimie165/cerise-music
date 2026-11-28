#include "audio/volume_balance.hpp"
#include "audio/audio_decoder.hpp"
#include "core/ffmpeg.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <format>
extern "C" {
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavfilter/buffersrc.h>
#include <libavutil/opt.h>
}

namespace cerise {
namespace {
struct GraphCloser {
    void operator()(AVFilterGraph* graph) const noexcept { avfilter_graph_free(&graph); }
};
} // namespace

float balanceGain(const Loudness& loudness) {
    // Close to Apple Music's Sound Check level; quiet tracks may rise by at most 6 dB.
    constexpr double target = -16, maxBoost = 6, peakCeiling = -1;
    auto gain = target - loudness.lufs;
    if (gain > 0) {
        // Only a known peak proves the headroom, and a typical level is no reason to boost.
        gain = loudness.source != LoudnessSource::typical && loudness.peak > 0
                   ? std::min({gain, maxBoost, peakCeiling - 20 * std::log10(loudness.peak)})
                   : 0;
        gain = std::max(gain, 0.0);
    }
    return static_cast<float>(std::pow(10.0, gain / 20));
}

struct LoudnessMeter::State {
    int rate = 0;
    std::unique_ptr<AVFilterGraph, GraphCloser> graph{avfilter_graph_alloc()};
    Frame frame{av_frame_alloc()};
    AVFilterContext* source = nullptr;
    AVFilterContext* meter = nullptr;
    AVFilterContext* sink = nullptr;
    std::int64_t frames = 0;
    float peak = 0;
    void drain() {
        for (;;) {
            av_frame_unref(frame.get());
            const auto result = av_buffersink_get_frame(sink, frame.get());
            if (result == AVERROR(EAGAIN) || result == AVERROR_EOF)
                break;
            avChecked(result);
        }
    }
};

LoudnessMeter::LoudnessMeter(int sampleRate) : state_(std::make_unique<State>()) {
    auto& s = *state_;
    s.rate = sampleRate;
    if (!s.graph || !s.frame)
        throw std::bad_alloc();
    s.graph->nb_threads = 1;
    avChecked(avfilter_graph_create_filter(
        &s.source, avfilter_get_by_name("abuffer"), "input",
        std::format("sample_rate={0}:sample_fmt=flt:channel_layout=stereo:time_base=1/{0}",
                    sampleRate)
            .c_str(),
        nullptr, s.graph.get()));
    avChecked(avfilter_graph_create_filter(&s.meter, avfilter_get_by_name("ebur128"), "meter",
                                           "framelog=quiet", nullptr, s.graph.get()));
    avChecked(avfilter_graph_create_filter(&s.sink, avfilter_get_by_name("abuffersink"), "output",
                                           nullptr, nullptr, s.graph.get()));
    avChecked(avfilter_link(s.source, 0, s.meter, 0));
    avChecked(avfilter_link(s.meter, 0, s.sink, 0));
    avChecked(avfilter_graph_config(s.graph.get(), nullptr));
}
LoudnessMeter::~LoudnessMeter() = default;

void LoudnessMeter::push(std::span<const float> samples) {
    auto& s = *state_;
    const auto count = static_cast<int>(samples.size() / AudioDecoder::channels);
    if (count == 0)
        return;
    for (const auto sample : samples)
        s.peak = std::max(s.peak, std::abs(sample));
    av_frame_unref(s.frame.get());
    s.frame->format = AV_SAMPLE_FMT_FLT;
    s.frame->sample_rate = s.rate;
    s.frame->nb_samples = count;
    s.frame->ch_layout = AV_CHANNEL_LAYOUT_STEREO;
    s.frame->pts = s.frames;
    avChecked(av_frame_get_buffer(s.frame.get(), 0));
    std::memcpy(s.frame->data[0], samples.data(), samples.size_bytes());
    avChecked(av_buffersrc_add_frame_flags(s.source, s.frame.get(), 0));
    s.drain();
    s.frames += count;
}

std::optional<Loudness> LoudnessMeter::finish() {
    auto& s = *state_;
    if (s.frames < s.rate)
        return std::nullopt;
    avChecked(av_buffersrc_add_frame_flags(s.source, nullptr, 0));
    s.drain();
    double lufs = 0;
    avChecked(av_opt_get_double(s.meter->priv, "integrated", 0, &lufs));
    // The absolute gate leaves silence at -70 LUFS.
    if (!std::isfinite(lufs) || lufs <= -70)
        return std::nullopt;
    return Loudness{lufs, s.peak};
}

std::optional<Loudness> measureLoudness(const std::string& input, std::stop_token stop) {
    constexpr int rate = 48000;
    AudioDecoder decoder(input, rate, stop);
    LoudnessMeter meter(rate);
    while (!stop.stop_requested()) {
        const auto samples = decoder.read();
        if (samples.empty())
            return meter.finish();
        meter.push(samples);
    }
    return std::nullopt;
}
} // namespace cerise
