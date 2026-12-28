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
    static void cleanupTemporaryFiles();
    enum class Mode { unavailable, off, sonic, dts, atmosHeadphones, atmosSpeakers };
    static Mode mode(const std::wstring& endpoint);
    static bool supportsAtmos(Mode value) {
        return value == Mode::atmosHeadphones || value == Mode::atmosSpeakers;
    }
    static bool usesHeadphones(Mode value) {
        return value == Mode::sonic || value == Mode::dts || value == Mode::atmosHeadphones;
    }
    // A null result leaves the stream on the player's PCM path.
    static std::unique_ptr<SpatialPlayback> open(const std::string& input,
                                                 const std::wstring& device, double position,
                                                 float volume, bool waitForReady = true);
    SpatialPlayback();
    ~SpatialPlayback();
    void play();
    void pause();
    void seek(double seconds);
    void volume(float value);
    void rampVolume(float value);
    Status openingStatus();
    Status update();
    double position() const;
    double duration() const;
    std::int64_t listenedMs() const;
    Mode openedMode() const;
    bool atmosActive() const;
};
} // namespace cerise
