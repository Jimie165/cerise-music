#pragma once
#include <array>
#include <complex>
#include <cstddef>
#include <span>
#include <vector>
namespace cerise {
/// Pulse detector for the reactive Now Playing background.
/// Ported from Lyricify Backgrounds' AppleMusicSpectrumAnalysis (Apache License 2.0).
class PulseAnalysis {
  public:
    static constexpr int reportsPerSecond = 120;
    explicit PulseAnalysis(int sampleRate);
    /// Feeds mono samples and appends one confirmed response in [0, 1] per report hop.
    void push(std::span<const float> samples, std::vector<float>& reports);
    void reset();

  private:
    struct FeatureState {
        float slowBassDecibels = 0;
        float slowReferenceDecibels = 0;
        float previousBassDecibels = 0;
        float sharpAttack = 0;
        bool initialized = false;
    };
    struct Band {
        float minimum;
        float maximum;
    };
    struct LowPass {
        float b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1 = 0, z2 = 0;
        void configure(float cutoff, int sampleRate);
        float process(float sample);
    };
    using Spectrum = std::vector<std::complex<float>>;

    int sampleRate_;
    std::vector<float> ring_;
    std::vector<float> window_, fastWindow_;
    std::vector<std::complex<float>> twiddles_;
    Spectrum spectrum_, fastSpectrum_;
    std::size_t writeIndex_ = 0, available_ = 0, sinceAnalysis_ = 0;
    LowPass lowCutoff_, bassCutoff_, referenceCutoff_;
    double transientBassPower_ = 0, transientReferencePower_ = 0;
    FeatureState feature_, fastFeature_, transientFeature_;
    std::array<float, 3> history_{};
    std::size_t historyIndex_ = 0, historyCount_ = 0;

    void pushSample(float sample, std::vector<float>& reports);
    float analyze();
    void transform(Spectrum& data) const;
    [[nodiscard]] double bandPower(Band band, const Spectrum& data) const;
    float bassResponse(const Spectrum& data, FeatureState& state) const;
    float confirm(float response, bool immediate);
};
} // namespace cerise
