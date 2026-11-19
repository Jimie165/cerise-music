#include "core/ffmpeg.hpp"
#include "core/common.hpp"

namespace cerise {
namespace {
struct DictionaryCloser {
    void operator()(AVDictionary* options) const noexcept { av_dict_free(&options); }
};
} // namespace
void avChecked(int result) {
    if (result < 0) {
        char message[AV_ERROR_MAX_STRING_SIZE]{};
        av_strerror(result, message, sizeof(message));
        throw Error("DECODE", message);
    }
}
Format openMedia(const std::string& input, AVIOInterruptCB interrupt) {
    // Warnings about recoverable stream damage would crowd the stderr kept for crash reports.
    av_log_set_level(AV_LOG_ERROR);
    std::unique_ptr<AVDictionary, DictionaryCloser> options;
    avChecked(av_dict_set(std::inout_ptr(options), "protocol_whitelist",
                          loopbackStream(input) ? "http,tcp" : "file", 0));
    avChecked(av_dict_set(std::inout_ptr(options), "rw_timeout", "10000000", 0));
    Format format(avformat_alloc_context());
    if (!format)
        throw std::bad_alloc();
    format->interrupt_callback = interrupt;
    // avformat_open_input frees the context on failure.
    avChecked(avformat_open_input(std::inout_ptr(format), input.c_str(), nullptr,
                                  std::inout_ptr(options)));
    avChecked(avformat_find_stream_info(format.get(), nullptr));
    return format;
}
} // namespace cerise
