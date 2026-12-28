#include "audio/audio_decoder.hpp"
#include "core/common.hpp"
#include "core/ffmpeg.hpp"
#include <array>
#include <atomic>
#include <cmath>
#include <limits>
#include <memory>
#include <vector>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libswresample/swresample.h>
}
namespace cerise {
namespace {
constexpr auto checked = avChecked;
struct CodecCloser {
    void operator()(AVCodecContext* codec) const noexcept { avcodec_free_context(&codec); }
};
struct PacketCloser {
    void operator()(AVPacket* packet) const noexcept { av_packet_free(&packet); }
};
struct ResamplerCloser {
    void operator()(SwrContext* converter) const noexcept { swr_free(&converter); }
};
} // namespace
struct AudioDecoder::State {
    // The interrupt callback state outlives the demuxer, which outlives the codec.
    std::atomic_bool interrupted{false};
    std::stop_token preparation;
    Format format;
    std::unique_ptr<AVCodecContext, CodecCloser> codec;
    std::unique_ptr<SwrContext, ResamplerCloser> converter;
    int rate = 0;
    unsigned channels = stereoChannels;
    // The input format the converter was built for.
    AVChannelLayout layout{};
    int sampleFormat = AV_SAMPLE_FMT_NONE, sampleRate = 0;
    Frame frame{av_frame_alloc()};
    std::unique_ptr<AVPacket, PacketCloser> packet{av_packet_alloc()};
    AVStream* stream{};
    std::int64_t target = AV_NOPTS_VALUE;
    // Consecutive packets the decoder rejected.
    int invalid = 0;
    std::vector<float> pcm;
    // Like ffmpeg, drop a damaged packet (or the partial frame a seek can land on) and continue;
    // only a long run of them means the stream itself is unusable.
    void rejected() {
        if (++invalid > 100)
            throw Error("DECODE", "Audio stream is corrupt");
    }
    ~State() { av_channel_layout_uninit(&layout); }
    // Streams may change layout or rate mid-way (HE-AAC, chained Ogg, joined MP3s); converting a
    // frame with a converter built for another format reads past its planes. Resampler delay
    // left in the old converter (well under a millisecond) is dropped.
    void prepareConverter() {
        if (converter && frame->format == sampleFormat && frame->sample_rate == sampleRate &&
            av_channel_layout_compare(&frame->ch_layout, &layout) == 0)
            return;
        converter.reset();
        av_channel_layout_uninit(&layout);
        checked(av_channel_layout_copy(&layout, &frame->ch_layout));
        sampleFormat = frame->format;
        sampleRate = frame->sample_rate;
        AVChannelLayout outputLayout{};
        av_channel_layout_default(&outputLayout, static_cast<int>(channels));
        const auto result = swr_alloc_set_opts2(
            std::out_ptr(converter), &outputLayout, AV_SAMPLE_FMT_FLT, rate, &layout,
            static_cast<AVSampleFormat>(sampleFormat), sampleRate, 0, nullptr);
        checked(result);
        checked(swr_init(converter.get()));
    }
    std::span<const float> convert(int skip, bool drain) {
        const int samples = drain ? 0 : frame->nb_samples;
        const int capacity = swr_get_out_samples(converter.get(), samples);
        checked(capacity);
        pcm.resize(static_cast<std::size_t>(capacity) * channels);
        const std::array output{static_cast<uint8_t*>(static_cast<void*>(pcm.data()))};
        const int count = swr_convert(converter.get(), output.data(), capacity,
                                      drain ? nullptr : frame->extended_data, samples);
        checked(count);
        const auto first = std::min(skip, count);
        return std::span(pcm).subspan(static_cast<std::size_t>(first) * channels,
                                      static_cast<std::size_t>(count - first) * channels);
    }
};
AudioDecoder::AudioDecoder(const std::string& input, int outputRate, std::stop_token preparation,
                           unsigned deviceChannels)
    : state_(std::make_unique<State>()) {
    auto& s = *state_;
    s.preparation = preparation;
    if (!s.frame || !s.packet)
        throw std::bad_alloc();
    s.format = openMedia(
        input, {[](void* opaque) -> int {
                    const auto& state = *static_cast<State*>(opaque);
                    return state.interrupted.load() || state.preparation.stop_requested() ? 1 : 0;
                },
                &s});
    const AVCodec* decoder{};
    const int index = av_find_best_stream(s.format.get(), AVMEDIA_TYPE_AUDIO, -1, -1, &decoder, 0);
    checked(index);
    s.stream = s.format->streams[index];
    s.codec.reset(avcodec_alloc_context3(decoder));
    if (!s.codec)
        throw std::bad_alloc();
    checked(avcodec_parameters_to_context(s.codec.get(), s.stream->codecpar));
    s.codec->pkt_timebase = s.stream->time_base;
    checked(avcodec_open2(s.codec.get(), decoder, nullptr));
    setOutputFormat(outputRate, deviceChannels);
}
void AudioDecoder::setOutputFormat(int outputRate, unsigned deviceChannels) {
    const auto source = sourceChannels();
    state_->rate = outputRate;
    state_->channels =
        source == 6 || source == 8 ? std::min(source, deviceChannels) : stereoChannels;
}
unsigned AudioDecoder::sourceChannels() const {
    return static_cast<unsigned>(state_->codec->ch_layout.nb_channels);
}
unsigned AudioDecoder::outputChannels() const { return state_->channels; }
AudioDecoder::~AudioDecoder() = default;
void AudioDecoder::finishPreparation() { state_->preparation = {}; }
void AudioDecoder::interrupt(bool enabled) { state_->interrupted.store(enabled); }
bool AudioDecoder::isDolbyJoc() const {
    const auto& s = *state_;
    return s.codec->codec_id == AV_CODEC_ID_EAC3 &&
           (s.stream->codecpar->profile == AV_PROFILE_EAC3_DDP_ATMOS ||
            s.codec->profile == AV_PROFILE_EAC3_DDP_ATMOS);
}
std::optional<std::uint64_t> AudioDecoder::endFrame() const {
    const auto& s = *state_;
    const auto* descriptor = avcodec_descriptor_get(s.codec->codec_id);
    const bool pcm = descriptor && std::string_view(descriptor->name).starts_with("pcm_") &&
                     std::string_view(s.format->iformat->name) == "wav";
    if (s.codec->sample_rate != s.rate || s.stream->duration <= 0 ||
        (!pcm && s.codec->codec_id != AV_CODEC_ID_FLAC))
        return std::nullopt;
    return static_cast<std::uint64_t>(
        av_rescale_q(s.stream->duration, s.stream->time_base, AVRational{1, s.rate}));
}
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
    // Demuxers that locate frames by scanning (FLAC near its end, for one) can fail for a target
    // they cannot bracket. Starting earlier is always correct, as read() skips up to target.
    int result = -1;
    for (const int back : {0, 1, 10}) {
        const auto start =
            std::max(origin, first - av_rescale_q(back, AVRational{1, 1}, s.stream->time_base));
        // An interrupted or failed read leaves an error in the I/O context, which avio_seek keeps.
        if (s.format->pb)
            s.format->pb->error = 0;
        result = avformat_seek_file(s.format.get(), s.stream->index, INT64_MIN, start, start, 0);
        if (result >= 0 || start == origin)
            break;
    }
    checked(result);
    avcodec_flush_buffers(s.codec.get());
    av_packet_unref(s.packet.get());
    av_frame_unref(s.frame.get());
    s.converter.reset();
    s.target = target;
    s.invalid = 0;
}
std::span<const float> AudioDecoder::read() {
    auto& s = *state_;
    for (;;) {
        const int result = avcodec_receive_frame(s.codec.get(), s.frame.get());
        if (result == AVERROR_EOF)
            return s.converter ? s.convert(0, true) : std::span<const float>{};
        if (result == AVERROR(EAGAIN)) {
            int status{};
            do {
                av_packet_unref(s.packet.get());
                status = av_read_frame(s.format.get(), s.packet.get());
            } while (status >= 0 && s.packet->stream_index != s.stream->index);
            if (status != AVERROR_EOF)
                checked(status);
            const int sent = avcodec_send_packet(s.codec.get(),
                                                 status == AVERROR_EOF ? nullptr : s.packet.get());
            if (sent != AVERROR_INVALIDDATA)
                checked(sent);
            else
                s.rejected();
            continue;
        }
        if (result == AVERROR_INVALIDDATA) {
            s.rejected();
            continue;
        }
        checked(result);
        s.invalid = 0;
        s.prepareConverter();
        int skip = 0;
        if (s.target != AV_NOPTS_VALUE && s.frame->best_effort_timestamp != AV_NOPTS_VALUE) {
            const auto delta = std::max<int64_t>(0, s.target - s.frame->best_effort_timestamp);
            skip = static_cast<int>(std::min<int64_t>(
                INT_MAX, av_rescale_q(delta, s.stream->time_base, AVRational{1, s.rate})));
        }
        auto output = s.convert(skip, false);
        if (!output.empty()) {
            s.target = AV_NOPTS_VALUE;
            return output;
        }
    }
}
} // namespace cerise
