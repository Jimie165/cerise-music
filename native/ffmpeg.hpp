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
// Opens a local file or a loopback stream and reads its stream parameters.
Format openMedia(const std::string& input, AVIOInterruptCB interrupt = {});
} // namespace cerise
