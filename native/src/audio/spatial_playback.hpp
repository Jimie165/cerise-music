#pragma once
#include <cstdint>
#include <memory>
#include <string>

namespace cerise {
class SpatialPlayback {
    struct State;
    std::unique_ptr<State> state_;

  public:
    enum class Status { ready, buffering, ended, failed };
    // A null result leaves the stream on the player's PCM path.
    static std::unique_ptr<SpatialPlayback>
    open(const std::string& input, const std::wstring& device, double position, float volume);
    SpatialPlayback();
    ~SpatialPlayback();
    void play();
    void pause();
    void seek(double seconds);
    void volume(float value);
    Status update();
    double position() const;
    std::int64_t listenedMs() const;
    bool atmosActive() const;
};
} // namespace cerise
