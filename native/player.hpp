#pragma once
#include "audio_decoder.hpp"
#include "common.hpp"
#include "prepared_audio.hpp"
#include "pulse_analysis.hpp"
#include "system_media.hpp"
#include <array>
#include <atomic>
#include <condition_variable>
#include <miniaudio.h>
#include <mutex>
#include <thread>
namespace cerise {
class Player {
    struct Buffer {
        ma_pcm_rb ring{};
        std::atomic<std::uint64_t> frames{0};
        Buffer();
        ~Buffer();
    };

    struct Deck {
        std::array<Buffer, 2> buffers_;
        std::atomic<Buffer*> active_{&buffers_[0]};
        std::unique_ptr<AudioDecoder> decoder_;
        std::vector<float> preparedPcm_;
        // Reader progress wakes preparation waits; the audio callback never takes this mutex.
        std::mutex progressMutex_;
        std::condition_variable_any progress_;
        std::atomic_bool eof_{false}, failed_{false};
        // Output frames in this session, including playback across seeks.
        std::atomic<std::uint64_t> listened_{0};
        std::string failure_;
        double start_ = 0;
        Json args = Json::object();
        std::jthread reader_;
    };
    std::unique_ptr<Deck> current_ = std::make_unique<Deck>(), next_;
    std::atomic<Deck*> audible_{current_.get()}, queued_{nullptr};
    void cancelNext();
    void stopDeck(Deck& deck);
    std::atomic<std::uint64_t> callbackEpoch_{0};
    Emit emit_;
    ma_context context_{};
    ma_device device_{};
    // Mono copy of the decoded output, produced by the device callback while reactive.
    ma_pcm_rb monoRing_{};
    bool contextReady_ = false, deviceReady_ = false, monoRingReady_ = false;
    bool nullOutput_;
    ma_pcm_rb captureRing_{};
    bool captureReady_ = false;
    bool outputErrorReported_ = false;
    PreparedAudio prepared_;
    std::unique_ptr<SystemMedia> systemMedia_;
    std::atomic_bool playing_{false}, unavailable_{false};
    std::atomic<float> volume_{1};
    std::atomic_bool reactive_{false};
    std::uint64_t session_ = 0;
    double duration_ = 0;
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
    void seekDecoder(double position, Deck& deck);
    void stopReader(Deck& deck);
    // Returns once no device callback is still using a buffer pointer or playing_ value it read
    // before the caller's last change.
    void waitForCallback() const;
    Json outputs();

  public:
    /// How the current session ended during a tick: "completed" or "error" with its message.
    struct Outcome {
        std::string reason;
        std::string message;
    };
    Player(Emit emit, bool nullOutput);
    ~Player();
    Player(const Player&) = delete;
    Player& operator=(const Player&) = delete;
    void holdNext() {
        queued_.store(nullptr);
        waitForCallback();
    }
    void armNext() {
        if (next_)
            queued_.store(next_.get());
    }
    bool advanced() const { return audible_.load() != current_.get(); }
    Json advance(std::uint64_t session);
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
