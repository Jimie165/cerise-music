#pragma once
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <stop_token>
#include <string>

namespace cerise {
// Single-threaded demuxer, codec and sample converter for one open track.
class AudioDecoder {
    struct State;
    std::unique_ptr<State> state_;

  public:
    static constexpr int stereoChannels = 2;
    unsigned outputChannels() const;
    unsigned sourceChannels() const;
    explicit AudioDecoder(const std::string& input, int outputRate,
                          std::stop_token preparation = {},
                          unsigned deviceChannels = stereoChannels);
    ~AudioDecoder();
    // Before the first read, a queued source can follow a rebuilt output without reopening it.
    void setOutputFormat(int outputRate, unsigned deviceChannels);
    void seek(double seconds);
    std::optional<std::uint64_t> endFrame() const;
    bool isDolbyJoc() const;
    // Interleaved PCM at the device rate. The view lives until the next read or seek.
    std::span<const float> read();
    void interrupt(bool enabled);
    void finishPreparation();
};
} // namespace cerise
