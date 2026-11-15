#include "core/ffmpeg.hpp"
#include "core/common.hpp"

namespace cerise {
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
    AVDictionary* options{};
    const std::unique_ptr<AVDictionary*, void (*)(AVDictionary**)> optionsGuard(&options,
                                                                                av_dict_free);
    avChecked(av_dict_set(&options, "protocol_whitelist",
                          loopbackStream(input) ? "http,tcp" : "file", 0));
    avChecked(av_dict_set(&options, "rw_timeout", "10000000", 0));
    auto* context = avformat_alloc_context();
    if (!context)
        throw std::bad_alloc();
    context->interrupt_callback = interrupt;
    // avformat_open_input frees the context on failure.
    avChecked(avformat_open_input(&context, input.c_str(), nullptr, &options));
    Format format(context);
    avChecked(avformat_find_stream_info(format.get(), nullptr));
    return format;
}
} // namespace cerise
