#pragma once
#include <memory>
#include <string>
extern "C" {
#include <libavformat/avformat.h>
}

namespace cerise {
void avChecked(int result);
struct FormatClose {
    void operator()(AVFormatContext* format) const { avformat_close_input(&format); }
};
using Format = std::unique_ptr<AVFormatContext, FormatClose>;
struct FrameCloser {
    void operator()(AVFrame* frame) const noexcept { av_frame_free(&frame); }
};
using Frame = std::unique_ptr<AVFrame, FrameCloser>;
// Opens a local file or a loopback stream and reads its stream parameters.
Format openMedia(const std::string& input, AVIOInterruptCB interrupt = {});
} // namespace cerise
