#pragma once
#include "common.hpp"
#include "process.hpp"
#include "pulse_analysis.hpp"
#include "system_media.hpp"
#include <array>
#include <atomic>
#include <miniaudio.h>
#include <thread>
namespace cerise {
class Player {
    fs::path tools_;
    Emit emit_;
    ma_context context_{};
    ma_device device_{};
    ma_pcm_rb ring_{};
    // Mono copy of the decoded output, produced by the device callback while reactive.
    ma_pcm_rb monoRing_{};
    bool contextReady_ = false, deviceReady_ = false, ringReady_ = false, monoRingReady_ = false;
    bool nullOutput_;
    bool outputErrorReported_ = false;
    std::unique_ptr<Child> decoder_;
    std::jthread reader_;
    std::unique_ptr<SystemMedia> systemMedia_;
    std::atomic_bool playing_{false}, eof_{false}, failed_{false}, unavailable_{false};
    std::atomic<std::uint64_t> frames_{0};
    // Frames actually sent to the device in this session, across seeks and reloads.
    std::atomic<std::uint64_t> listened_{0};
    std::atomic<float> volume_{1};
    std::atomic_bool reactive_{false};
    std::string failure_;
    std::uint64_t session_ = 0;
    double start_ = 0, duration_ = 0;
    std::string path_, inputPath_, quality_, state_ = "idle";
    Json devices_ = Json::array();
    std::vector<ma_device_id> deviceIds_;
    std::optional<std::string> preference_;
    std::optional<std::string> activeDevice_;
    PulseAnalysis pulse_;
    std::vector<float> pulseReports_;
    static void callback(ma_device* device, void* output, const void* input,
                         ma_uint32 frames) noexcept;
    void stopDecoder();
    void createDevice();
    void startDecoder(double position);
    void waitForInitialBuffer();
    Json outputs();

  public:
    /// How the current session ended during a tick: "completed" or "error" with its message.
    struct Outcome {
        std::string reason;
        std::string message;
    };
    Player(fs::path tools, Emit emit, bool nullOutput);
    ~Player();
    Player(const Player&) = delete;
    Player& operator=(const Player&) = delete;
    Json snapshot();
    std::optional<Outcome> tick();
    std::uint64_t session() const { return session_; }
    const std::string& identity() const { return path_; }
    double duration() const { return duration_; }
    double position() const;
    std::int64_t listenedMs() const;
    Json dispatch(std::string_view method, const Json& args, std::uint64_t loadSession);
};
} // namespace cerise
