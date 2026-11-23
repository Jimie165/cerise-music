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
    static constexpr int channels = 2;
    explicit AudioDecoder(const std::string& input, int outputRate,
                          std::stop_token preparation = {});
    ~AudioDecoder();
    void seek(double seconds);
    std::optional<std::uint64_t> endFrame() const;
    bool isDolbyJoc() const;
    // Interleaved stereo at the device rate. The view lives until the next read or seek.
    std::span<const float> read();
    void interrupt(bool enabled);
    void finishPreparation();
};
} // namespace cerise
