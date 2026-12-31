#pragma once
#include "audio/audio_decoder.hpp"
#include "audio/mix_bands.hpp"
#include "audio/mix_clock.hpp"
#include "audio/output_limiter.hpp"
#include "audio/pcm_queue.hpp"
#include "audio/prepared_audio.hpp"
#include "audio/pulse_analysis.hpp"
#include "audio/spatial_pulse.hpp"
#include "audio/volume_balance.hpp"
#include "core/common.hpp"
#include "platform/headphone_output.hpp"
#include "platform/spatial_playback.hpp"
#include "platform/system_media.hpp"
#include <array>
#include <atomic>
#include <condition_variable>
#include <functional>
#include <future>
#include <miniaudio.h>
#include <mutex>
#include <thread>
namespace cerise {
class Player {
    struct Buffer {
        PcmQueue ring;
        std::atomic<std::uint64_t> frames{0};
        std::atomic<std::uint64_t> outputFrames{0};
        std::uint64_t sourceStart = 0;
        double outputStart = 0;
        std::atomic<double> outputPosition{0};
        std::atomic<const MixClock*> clock{nullptr};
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
        std::atomic<std::uint64_t> listened_{0}, endFrame{0};
        std::atomic<unsigned> pendingFrames{0};
        // Last explicit user seek; retained across quality/output reloads.
        std::atomic<std::uint64_t> crossfadeSeekFrame{0};
        std::string failure_;
        ma_uint32 fadeTotal = 0, fadeDone = 0, fadeRequested = 0;
        float fadeOutGain = 1, fadeInGain = 0, recoveryGain = 1;
        ma_uint32 sampleRate = 48000, channels = 2, sourceChannels = 2;
        double start_ = 0;
        Json args = Json::object();
        std::jthread reader_;
        std::atomic<const MixClock*> clock{nullptr};
        std::vector<std::unique_ptr<MixClock>> clocks;
        MixBands bands;
        EchoOutEffect echoOut;
        ReverbOutEffect reverbOut;
        float bandWet = 0;
        struct IncomingBands {
            std::array<double, 3> gains;
            bool sweep, flatBands;
        };
        std::optional<IncomingBands> incomingBands;
        // Both filters are used only by plans with filter knots.
        SweepFilter sweepLow{false}, sweepHigh{true};
        float normalGain = 1;
        // Only when the reader and callback no longer borrow the old clocks.
        void clearMixClock() {
            clock.store(nullptr);
            for (auto& buffer : buffers_)
                buffer.clock.store(nullptr);
            clocks.clear();
            normalGain = 1;
        }
        float mixLevel = 1, mixExitGain = 1;
        std::atomic_bool mixMissed{false};
        // Protected by progressMutex_: source input consumed by the tempo processor.
        double sourcePosition = 0;
        std::uint64_t sourceEndFrame = 0;
        // Volume balance: set when the deck's track is assigned, never while it plays.
        std::string loudnessKey, loudnessStamp;
        // The best known level for playback, including the platform estimate or library typical.
        std::optional<Loudness> stored;
        // Published by a reader that decoded the whole track from its start (measuredReady).
        std::optional<Loudness> measured;
        std::atomic<float> balanceGain{1};
        // A gain measured while queued; the callback locks it at the first frame.
        static constexpr float gainOpen = -1, gainLocked = -2;
        std::atomic<float> arrivingGain{gainOpen};
        float pcmBalance = 1, spatialBalance = 1;
        bool loudnessMeasured = false; // This exact source has a local measurement.
        std::atomic_bool measuredReady{false};
    };
    std::unique_ptr<Deck> current_ = std::make_unique<Deck>(), next_, retiring_;
    std::atomic<Deck*> audible_{current_.get()}, queued_{nullptr}, fading_{nullptr};
    std::atomic<Deck*> mixFollowing_{nullptr};
    std::atomic<Deck*> pcmTail_{nullptr}, nativeDeck_{nullptr};
    void cancelNext(bool restoreClock = true);
    void cancelMixPlan();
    bool installPcmMix(std::unique_ptr<MixClock> a, std::unique_ptr<MixClock> b, double gain);
    // Restarts a queued deck from source zero at native speed; call with the queue held.
    void dropIncomingClock();
    void stopDeck(Deck& deck);
    std::atomic<std::uint64_t> callbackEpoch_{0};
    Emit emit_;
    ma_context context_{};
    ma_device device_{};
    // Mono copy of the decoded output, produced by the device callback while reactive.
    ma_pcm_rb monoRing_{};
    bool contextReady_ = false, deviceReady_ = false, monoRingReady_ = false;
    bool nullOutput_;
    std::atomic_bool autoMix_{false};
    ma_uint32 rate_ = 48000; // Deterministic null output; replaced by the device mix rate.
    ma_uint32 nullOutputRate_ = 48000, nullOutputChannels_ = 2;
    unsigned outputChannels_ = 2;
    std::unique_ptr<HeadphoneOutput> headphones_;
    std::int64_t headphonesIdleAt_ = 0;
    enum class OutputChange { none, pcm, spatial };
    std::future<OutputChange> formatCheck_;
    std::atomic_bool virtualRoute_{false};
    SpatialPlayback::Mode outputMode_ = SpatialPlayback::Mode::off;
    bool reportedVirtualRoute_ = false;
    bool ignoreFormatCheck_ = false;
    std::string endpoint() const;
    bool ensureOutput(unsigned channels);
    static void render(Player& player, float* samples, unsigned channels, ma_uint32 frameCount,
                       bool headphones) noexcept;
    bool nullOutputFailOpen_ = false, nullOutputFailRelease_ = false, deviceStale_ = false;
    bool nullOutputFormatChanged_ = false, nullOutputFailRestart_ = false;
    std::int64_t lastOutputCheck_ = 0;
    std::uint64_t lastOutputEpoch_ = 0;
    std::atomic<std::int64_t> reroutedAt_{0};
    std::atomic<ma_uint32> reroutedRate_{0};
    float rampStep_ = 0;
    double crossfadeSeconds_ = 0;
    std::atomic_bool rerouted_{false};
    ma_pcm_rb captureRing_{};
    bool captureReady_ = false;
    bool outputErrorReported_ = false;
    bool spatialBuffering_ = false;
    bool spatialArmed_ = false;
    std::atomic_bool volumeBalance_{false};
    PreparedAudio prepared_;
    std::unique_ptr<SpatialPlayback> spatial_, spatialNext_, spatialTail_;
    std::string spatialEndpoint_;
    struct SpatialMix {
        double cue, entry, duration, fadeIn;
    };
    std::optional<SpatialMix> spatialMix_;
    double spatialNextEntry_ = 0;
    std::int64_t spatialNextQueuedAt_ = 0;
    std::int64_t spatialEndWaitUntil_ = 0;
    double spatialFadeSeconds_ = 0, spatialFadeRequested_ = 0, spatialFadeProgress_ = 0;
    double spatialFadeEntry_ = 0, spatialFadeInSeconds_ = 0;
    void clearSpatialMix();
    double spatialTransitionDuration() const;
    double spatialCrossfade(double duration) const;
    bool shouldFallbackSpatialNext();
    SpatialPlayback::Status prepareSpatialEntry(double entry);
    bool startSpatialTransition(double remaining, double requested, double entry, double fadeIn);
    bool advanceSpatialAtEnd();
    void spatialGains();
    float balanceTarget(const Deck& deck) const;
    float spatialBalance(Deck& deck) const;
    void findDeckLoudness(Deck& deck);
    void assignLoudness(Deck& deck, bool joc);
    void saveMeasuredLoudness();
    void finishSpatialTail(std::string_view reason);
    void beginSpatialTransition();
    void updateSpatialTransition(SpatialPlayback::Status status);
    std::string retiredReason_ = "completed";
    struct OutputTag {
        Deck* current;
        Buffer* currentBuffer;
        Deck* tail;
        Buffer* tailBuffer;
        double currentPosition = 0, tailPosition = 0;
        OutputTag(Deck* c = nullptr, Buffer* b = nullptr, Deck* t = nullptr,
                  Buffer* tb = nullptr) noexcept
            : current(c), currentBuffer(b), tail(t), tailBuffer(tb) {}
    };
    OutputLimiter<OutputTag> limiter_;
    std::atomic<ma_uint32> transitionFrames_{0};
    std::atomic<float> pcmTransitionGain_{1};
    void setCrossfade(double seconds);
    void resetOutput();
    void outputFrame(float* output, unsigned channels, std::array<float, 8> samples,
                     OutputTag tag = {}, float peakCeiling = 1.0F) noexcept;
    std::unique_ptr<SystemMedia> systemMedia_;
    std::atomic_bool playing_{false}, unavailable_{false};
    std::atomic<float> volume_{1};
    std::atomic<bool> muted_{true}, rampSilent_{true};
    float gateGain_ = 0, volumeGain_ = 1;
    void fadeOut();
    std::atomic_bool reactive_{false};
    std::uint64_t session_ = 0;
    double duration_ = 0;
    std::string path_, inputPath_, quality_, state_ = "idle";
    Json devices_ = Json::array();
    std::vector<ma_device_id> deviceIds_;
    std::optional<std::string> preference_;
    std::optional<std::string> activeDevice_;
    PulseAnalysis pulse_;
    std::vector<PulseAnalysis::Report> pulseReports_;
    // Native Atmos output bypasses the PCM callback; its pulse comes from a side decode.
    std::unique_ptr<SpatialPulse> spatialPulse_;
    std::vector<float> spatialMono_;
    void emitPulse();
    static void callback(ma_device* device, void* output, const void* input,
                         ma_uint32 frames) noexcept;
    void stopDecoder(std::string_view tailReason = "completed", bool clearNext = true);
    void createDevice(bool start = true);
    ma_result synchronizeDiscardedDevice(bool start) noexcept;
    void discardDevice() noexcept;
    bool rerouteTimedOut() const;
    OutputChange checkOutput(bool poll);
    bool hasSpatialNext() const { return spatialNext_ != nullptr; }
    void preparePcmOutput(Deck& deck, const std::string& input);
    void startDecoder(double position, bool allowSpatial = true);
    void updateSystemMedia();
    void seekDecoder(double position, Deck& deck, bool preserveClock = false);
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
        spatialArmed_ = false;
        queued_.store(nullptr);
        waitForCallback();
    }
    void armNext() {
        spatialArmed_ = next_ && (spatial_ || hasSpatialNext());
        if (next_ && !spatialArmed_)
            queued_.store(next_.get());
    }
    bool advanced() const { return audible_.load() != current_.get(); }
    // A measurement stored after its track was queued: applied if none of it has been heard.
    void takeMeasurement(const std::string& key, const std::string& stamp,
                         const Loudness& loudness);
    bool spatialTransitionActive() const { return spatialTail_ || pcmTail_.load(); }
    void endTransition(std::string_view reason = "completed") {
        if (reason == "app_exit")
            fadeOut();
        finishSpatialTail(reason);
        const bool resume = playing_.exchange(false);
        waitForCallback();
        if (fading_.load())
            retiredReason_ = reason;
        fading_.store(nullptr);
        mixFollowing_.store(nullptr);
        if (reason == "app_exit")
            resetOutput();
        playing_.store(resume);
    }
    std::optional<Json> retiredSnapshot() const;
    void drainRetired();
    void releaseRetired();
    Json advance(std::uint64_t session);
    Json snapshot();
    std::optional<Outcome> tick();
    std::uint64_t session() const { return session_; }
    const std::string& identity() const { return path_; }
    double duration() const { return duration_; }
    double position() const;
    std::int64_t listenedMs() const;
    Json dispatch(std::string_view method, const Json& args, std::uint64_t loadSession);
    // Persisted loudness by track key; the player itself never touches storage. A lookup also
    // returns the content stamp the track has now, which a later save must still match.
    struct StoredLoudness {
        std::optional<Loudness> loudness;
        std::string stamp;
    };
    std::function<StoredLoudness(const std::string& key)> findLoudness;
    // Must not block: called on the audio thread.
    std::function<void(const std::string& key, const std::string& stamp, const Loudness& loudness)>
        saveLoudness;
};
} // namespace cerise
