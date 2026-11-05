#pragma once
#include <memory>
#include <span>
#include <string>

namespace cerise {
// Single-threaded demuxer, codec and sample converter for one open track.
class AudioDecoder {
    struct State;
    std::unique_ptr<State> state_;

  public:
    static constexpr int rate = 48000, channels = 2;
    explicit AudioDecoder(const std::string& input);
    ~AudioDecoder();
    void seek(double seconds);
    // Interleaved stereo at the device rate. The view lives until the next read or seek.
    std::span<const float> read();
    void interrupt(bool enabled);
};
} // namespace cerise
