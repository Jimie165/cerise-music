#include "audio_decoder.hpp"
#include "common.hpp"
#include <atomic>
#include <cmath>
#include <limits>
#include <vector>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libswresample/swresample.h>
}
namespace cerise {
namespace {
void checked(int result) {
    if (result < 0) {
        char message[AV_ERROR_MAX_STRING_SIZE]{};
        av_strerror(result, message, sizeof(message));
        throw Error("DECODE", message);
    }
}
} // namespace
struct AudioDecoder::State {
    AVFormatContext* format = avformat_alloc_context();
    AVCodecContext* codec{};
    SwrContext* converter{};
    AVFrame* frame = av_frame_alloc();
    AVPacket* packet = av_packet_alloc();
    AVDictionary* options{};
    AVStream* stream{};
    std::atomic_bool interrupted{false};
    std::int64_t target = AV_NOPTS_VALUE;
    std::vector<float> pcm;
    ~State() {
        av_dict_free(&options);
        av_packet_free(&packet);
        av_frame_free(&frame);
        swr_free(&converter);
        avcodec_free_context(&codec);
        avformat_close_input(&format);
    }
    std::span<const float> convert(int skip, bool drain) {
        const int samples = drain ? 0 : frame->nb_samples;
        const int capacity = swr_get_out_samples(converter, samples);
        checked(capacity);
        pcm.resize(static_cast<std::size_t>(capacity) * channels);
        auto* output = static_cast<uint8_t*>(static_cast<void*>(pcm.data()));
        const int count = swr_convert(converter, &output, capacity,
                                      drain ? nullptr : frame->extended_data, samples);
        checked(count);
        const auto first = std::min(skip, count);
        return std::span(pcm).subspan(static_cast<std::size_t>(first) * channels,
                                      static_cast<std::size_t>(count - first) * channels);
    }
};
AudioDecoder::AudioDecoder(const std::string& input) : state_(std::make_unique<State>()) {
    auto& s = *state_;
    if (!s.format || !s.frame || !s.packet)
        throw std::bad_alloc();
    s.format->interrupt_callback = {
        [](void* opaque) -> int { return static_cast<State*>(opaque)->interrupted.load() ? 1 : 0; },
        &s};
    checked(av_dict_set(&s.options, "protocol_whitelist",
                        loopbackStream(input) ? "http,tcp" : "file", 0));
    checked(av_dict_set(&s.options, "rw_timeout", "10000000", 0));
    checked(avformat_open_input(&s.format, input.c_str(), nullptr, &s.options));
    checked(avformat_find_stream_info(s.format, nullptr));
    const AVCodec* decoder{};
    const int index = av_find_best_stream(s.format, AVMEDIA_TYPE_AUDIO, -1, -1, &decoder, 0);
    checked(index);
    s.stream = s.format->streams[index];
    s.codec = avcodec_alloc_context3(decoder);
    if (!s.codec)
        throw std::bad_alloc();
    checked(avcodec_parameters_to_context(s.codec, s.stream->codecpar));
    s.codec->pkt_timebase = s.stream->time_base;
    checked(avcodec_open2(s.codec, decoder, nullptr));
}
AudioDecoder::~AudioDecoder() = default;
void AudioDecoder::interrupt(bool enabled) { state_->interrupted.store(enabled); }
void AudioDecoder::seek(double seconds) {
    auto& s = *state_;
    const auto origin = s.stream->start_time == AV_NOPTS_VALUE ? 0 : s.stream->start_time;
    const auto ticks = seconds / av_q2d(s.stream->time_base);
    if (ticks >=
        static_cast<double>(std::numeric_limits<int64_t>::max() - std::max<int64_t>(origin, 0)))
        throw Error("INVALID_INPUT", "Seek position exceeds timestamp range");
    const auto target = origin + std::llround(ticks);
    // Compressed frames may depend on preceding packets (e.g. the MP3 bit reservoir).
    const auto preroll = av_rescale_q(1, AVRational{1, 10}, s.stream->time_base);
    const auto first = std::max(origin, target - preroll);
    // An interrupted read leaves AVERROR_EXIT in the I/O context, which avio_seek keeps.
    if (s.format->pb)
        s.format->pb->error = 0;
    checked(avformat_seek_file(s.format, s.stream->index, INT64_MIN, first, first, 0));
    avcodec_flush_buffers(s.codec);
    av_packet_unref(s.packet);
    av_frame_unref(s.frame);
    swr_free(&s.converter);
    s.target = target;
}
std::span<const float> AudioDecoder::read() {
    auto& s = *state_;
    for (;;) {
        const int result = avcodec_receive_frame(s.codec, s.frame);
        if (result == AVERROR_EOF)
            return s.converter ? s.convert(0, true) : std::span<const float>{};
        if (result == AVERROR(EAGAIN)) {
            int status{};
            do {
                av_packet_unref(s.packet);
                status = av_read_frame(s.format, s.packet);
            } while (status >= 0 && s.packet->stream_index != s.stream->index);
            if (status != AVERROR_EOF)
                checked(status);
            checked(avcodec_send_packet(s.codec, status == AVERROR_EOF ? nullptr : s.packet));
            continue;
        }
        checked(result);
        if (!s.converter) {
            const AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
            checked(swr_alloc_set_opts2(
                &s.converter, &stereo, AV_SAMPLE_FMT_FLT, rate, &s.frame->ch_layout,
                static_cast<AVSampleFormat>(s.frame->format), s.frame->sample_rate, 0, nullptr));
            checked(swr_init(s.converter));
        }
        int skip = 0;
        if (s.target != AV_NOPTS_VALUE && s.frame->best_effort_timestamp != AV_NOPTS_VALUE) {
            const auto delta = std::max<int64_t>(0, s.target - s.frame->best_effort_timestamp);
            skip = static_cast<int>(std::min<int64_t>(
                INT_MAX, av_rescale_q(delta, s.stream->time_base, AVRational{1, rate})));
        }
        auto output = s.convert(skip, false);
        if (!output.empty()) {
            s.target = AV_NOPTS_VALUE;
            return output;
        }
    }
}
} // namespace cerise
