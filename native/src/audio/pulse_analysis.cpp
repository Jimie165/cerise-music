// Ported from Lyricify Backgrounds (https://github.com/WXRIW/Lyricify-Backgrounds),
// AppleMusicSpectrumAnalysis.cs, licensed under the Apache License 2.0.
// Modified: rewritten in C++ for the core's decoded output stream; loopback capture,
// device latency scheduling and the render-side smoothing are not part of this port.
#include "audio/pulse_analysis.hpp"
#include <algorithm>
#include <cmath>
#include <numbers>
namespace cerise {
namespace {
constexpr std::size_t fftLength = 4096, fastFftLength = 2048;
constexpr float silenceFloorDecibels = -72;
constexpr float bassLevelFloorDecibels = -50, bassLevelCeilingDecibels = -18;
constexpr float bassDominanceFloorDecibels = 0, bassDominanceCeilingDecibels = 8;
constexpr float bassRiseFloorDecibels = 1.2F, bassRiseCeilingDecibels = 7;
constexpr float sharpAttackLevelFloorDecibels = -45;
constexpr float sharpAttackRiseFloorDecibels = 7, sharpAttackRiseCeilingDecibels = 14;
constexpr float sharpAttackReleaseSeconds = 0.09F;
constexpr float harmonicBassConfidenceFloor = 0.12F, harmonicBassConfidenceCeiling = 0.3F;
constexpr float harmonicBassAttackBoost = 0.9F;
constexpr float sustainedBassResponse = 0.1F;
constexpr float featureBaselineAttackSeconds = 1.1F, featureBaselineReleaseSeconds = 0.16F;
constexpr float immediateTriggerResponse = 0.72F, immediateTriggerSupportResponse = 0.32F;
constexpr float lowCutoffHertz = 25, bassCutoffHertz = 190, referenceCutoffHertz = 760;
constexpr float envelopeAttackSeconds = 0.006F, envelopeReleaseSeconds = 0.045F;
constexpr float sampleLimit = 4;

float smoothStep(float value) { return value * value * (3 - 2 * value); }
float smoothRange(float value, float floor, float ceiling) {
    return smoothStep(std::clamp((value - floor) / (ceiling - floor), 0.0F, 1.0F));
}
float decibels(double power) { return static_cast<float>(10 * std::log10(std::max(power, 1e-12))); }
float smoothBaseline(float current, float target, float seconds) {
    const float constant =
        target > current ? featureBaselineAttackSeconds : featureBaselineReleaseSeconds;
    const float mix = 1 - std::exp(-seconds / constant);
    return std::max(silenceFloorDecibels, current + (target - current) * mix);
}
void updateEnvelope(double& current, double target, int sampleRate) {
    const double seconds = target > current ? envelopeAttackSeconds : envelopeReleaseSeconds;
    const double retain = std::exp(-1 / (sampleRate * seconds));
    current = current * retain + target * (1 - retain);
}
void fillHann(std::vector<float>& window) {
    const auto last = static_cast<float>(window.size() - 1);
    for (std::size_t index = 0; index < window.size(); ++index)
        window[index] = 0.5F - 0.5F * std::cos(2 * std::numbers::pi_v<float> *
                                               static_cast<float>(index) / last);
}

// Bass level gated by dominance over the low mids and by a rise above a slow baseline.
float responseFromPowers(double bassPower, double referencePower, auto& state) {
    const float bassDecibels = decibels(bassPower);
    const float referenceDecibels = decibels(referencePower);
    if (!state.initialized) {
        // Leave headroom below the first report so a song beginning on a kick is still
        // recognized as a transient.
        state.slowBassDecibels =
            std::max(silenceFloorDecibels, bassDecibels - bassRiseCeilingDecibels);
        state.slowReferenceDecibels = referenceDecibels;
        state.previousBassDecibels = bassDecibels;
        state.initialized = true;
    }
    const float frameBassRise = std::max(0.0F, bassDecibels - state.previousBassDecibels);
    state.previousBassDecibels = bassDecibels;
    const float bassRise = std::max(0.0F, bassDecibels - state.slowBassDecibels);
    const float referenceRise = std::max(0.0F, referenceDecibels - state.slowReferenceDecibels);
    const float dominance = smoothRange(bassDecibels - referenceDecibels,
                                        bassDominanceFloorDecibels, bassDominanceCeilingDecibels);
    const float sharpAttackTarget = bassDecibels >= sharpAttackLevelFloorDecibels
                                        ? smoothRange(frameBassRise, sharpAttackRiseFloorDecibels,
                                                      sharpAttackRiseCeilingDecibels)
                                        : 0.0F;
    const float sharpAttackDecay =
        std::exp(-1.0F / (PulseAnalysis::reportsPerSecond * sharpAttackReleaseSeconds));
    state.sharpAttack = std::max(sharpAttackTarget, state.sharpAttack * sharpAttackDecay);

    // Give sharp, bass-dominant attacks a short-lived boost.
    const float harmonicBassConfidence =
        smoothRange(dominance, harmonicBassConfidenceFloor, harmonicBassConfidenceCeiling) *
        state.sharpAttack * harmonicBassAttackBoost;
    const float bassConfidence = std::max(dominance, harmonicBassConfidence);
    // Ease the reference penalty only for clearly bass-dominant attacks.
    const float referenceRiseRejection = 0.7F - dominance * 0.35F;
    const float bassOnlyRise = bassRise - referenceRise * referenceRiseRejection;

    constexpr float reportSeconds = 1.0F / PulseAnalysis::reportsPerSecond;
    state.slowBassDecibels = smoothBaseline(state.slowBassDecibels, bassDecibels, reportSeconds);
    state.slowReferenceDecibels =
        smoothBaseline(state.slowReferenceDecibels, referenceDecibels, reportSeconds);

    const float level = smoothRange(bassDecibels, bassLevelFloorDecibels, bassLevelCeilingDecibels);
    const float transient =
        smoothRange(bassOnlyRise, bassRiseFloorDecibels, bassRiseCeilingDecibels);
    const float response =
        level * bassConfidence * (sustainedBassResponse + (1 - sustainedBassResponse) * transient);
    return std::clamp(response, 0.0F, 1.0F);
}
} // namespace

void PulseAnalysis::LowPass::configure(float cutoff, int sampleRate) {
    constexpr float q = std::numbers::sqrt2_v<float> / 2;
    const auto rate = static_cast<float>(sampleRate);
    const float omega =
        2 * std::numbers::pi_v<float> * std::clamp(cutoff, 1.0F, rate * 0.49F) / rate;
    const float alpha = std::sin(omega) / (2 * q);
    const float inverseA0 = 1 / (1 + alpha);
    const float cosine = std::cos(omega);
    b0 = (1 - cosine) * 0.5F * inverseA0;
    b1 = (1 - cosine) * inverseA0;
    b2 = b0;
    a1 = -2 * cosine * inverseA0;
    a2 = (1 - alpha) * inverseA0;
    z1 = z2 = 0;
}
float PulseAnalysis::LowPass::process(float sample) {
    const float output = b0 * sample + z1;
    z1 = b1 * sample - a1 * output + z2;
    z2 = b2 * sample - a2 * output;
    return std::isfinite(output) ? output : 0.0F;
}

PulseAnalysis::PulseAnalysis(int sampleRate)
    : sampleRate_(sampleRate), ring_(fftLength), window_(fftLength), fastWindow_(fastFftLength),
      twiddles_(fftLength / 2), spectrum_(fftLength), fastSpectrum_(fastFftLength) {
    fillHann(window_);
    fillHann(fastWindow_);
    for (std::size_t index = 0; index < twiddles_.size(); ++index)
        twiddles_[index] = std::polar(1.0F, -2 * std::numbers::pi_v<float> *
                                                static_cast<float>(index) / fftLength);
    reset();
}

void PulseAnalysis::reset() {
    std::ranges::fill(ring_, 0.0F);
    writeIndex_ = available_ = sinceAnalysis_ = 0;
    lowCutoff_.configure(lowCutoffHertz, sampleRate_);
    bassCutoff_.configure(bassCutoffHertz, sampleRate_);
    referenceCutoff_.configure(referenceCutoffHertz, sampleRate_);
    transientBassPower_ = transientReferencePower_ = 0;
    feature_ = fastFeature_ = transientFeature_ = {};
    history_ = {};
    historyIndex_ = historyCount_ = 0;
}

void PulseAnalysis::push(std::span<const float> samples, std::vector<float>& reports) {
    for (const float sample : samples)
        pushSample(std::isfinite(sample) ? sample : 0.0F, reports);
}

void PulseAnalysis::pushSample(float sample, std::vector<float>& reports) {
    const float input = std::clamp(sample, -sampleLimit, sampleLimit);
    const float low = lowCutoff_.process(input);
    const float bassTop = bassCutoff_.process(input);
    const float referenceTop = referenceCutoff_.process(input);
    const float bass = bassTop - low;
    const float reference = referenceTop - bassTop;
    updateEnvelope(transientBassPower_, static_cast<double>(bass) * bass, sampleRate_);
    updateEnvelope(transientReferencePower_, static_cast<double>(reference) * reference,
                   sampleRate_);

    ring_[writeIndex_] = input;
    writeIndex_ = (writeIndex_ + 1) % fftLength;
    available_ = std::min(available_ + 1, fftLength);
    ++sinceAnalysis_;
    const auto hop = static_cast<std::size_t>(std::max(1, sampleRate_ / reportsPerSecond));
    if (available_ < fastFftLength || sinceAnalysis_ < hop)
        return;
    sinceAnalysis_ = 0;
    reports.push_back(analyze());
}

// Combines a fast envelope response with short- and long-window FFT responses.
float PulseAnalysis::analyze() {
    std::size_t read = (writeIndex_ + fftLength - fastFftLength) % fftLength;
    for (std::size_t index = 0; index < fastFftLength; ++index) {
        fastSpectrum_[index] = {ring_[read] * fastWindow_[index], 0.0F};
        read = (read + 1) % fftLength;
    }
    transform(fastSpectrum_);
    const float fastResponse = bassResponse(fastSpectrum_, fastFeature_);

    float preciseResponse = 0;
    if (available_ >= fftLength) {
        read = writeIndex_;
        for (std::size_t index = 0; index < fftLength; ++index) {
            spectrum_[index] = {ring_[read] * window_[index], 0.0F};
            read = (read + 1) % fftLength;
        }
        transform(spectrum_);
        preciseResponse = bassResponse(spectrum_, feature_);
    }

    const float transientResponse =
        responseFromPowers(std::max(transientBassPower_, 1e-12),
                           std::max(transientReferencePower_, 1e-12), transientFeature_);
    const float response = std::max(transientResponse, std::max(fastResponse, preciseResponse));
    const bool immediate = (transientResponse >= immediateTriggerResponse &&
                            fastResponse >= immediateTriggerSupportResponse) ||
                           (fastResponse >= immediateTriggerResponse &&
                            transientResponse >= immediateTriggerSupportResponse);
    return confirm(response, immediate);
}

// In-place radix-2 FFT, normalized by N like NAudio's forward transform.
void PulseAnalysis::transform(Spectrum& data) const {
    const std::size_t size = data.size();
    for (std::size_t index = 1, swap = 0; index < size; ++index) {
        std::size_t bit = size >> 1;
        for (; (swap & bit) != 0; bit >>= 1)
            swap ^= bit;
        swap ^= bit;
        if (index < swap)
            std::swap(data[index], data[swap]);
    }
    for (std::size_t length = 2; length <= size; length <<= 1) {
        const std::size_t stride = fftLength / length;
        const std::size_t half = length / 2;
        for (std::size_t start = 0; start < size; start += length)
            for (std::size_t offset = 0; offset < half; ++offset) {
                const auto even = data[start + offset];
                const auto odd = data[start + offset + half] * twiddles_[offset * stride];
                data[start + offset] = even + odd;
                data[start + offset + half] = even - odd;
            }
    }
    const float scale = 1.0F / static_cast<float>(size);
    for (auto& value : data)
        value *= scale;
}

double PulseAnalysis::bandPower(Band band, const Spectrum& data) const {
    const auto size = static_cast<float>(data.size());
    const auto rate = static_cast<float>(sampleRate_);
    const auto first =
        std::max<std::size_t>(1, static_cast<std::size_t>(std::ceil(band.minimum * size / rate)));
    const auto last = std::min(data.size() / 2 - 1,
                               static_cast<std::size_t>(std::floor(band.maximum * size / rate)));
    if (last < first)
        return 0;
    double squared = 0;
    for (std::size_t bin = first; bin <= last; ++bin) {
        // Four compensates for the negative-frequency half and the Hann coherent gain.
        const auto value = data[bin] * 4.0F;
        squared += static_cast<double>(std::norm(value));
    }
    // Normalize by bin count so wider bands do not dominate solely by containing more bins.
    return squared / (3.0 * static_cast<double>(last - first + 1));
}

float PulseAnalysis::bassResponse(const Spectrum& data, FeatureState& state) const {
    // Overlapping trigger bands cover deep kicks and higher bass notes.
    const double lowBass = bandPower({30, 105}, data);
    const double bassNote = bandPower({75, 155}, data);
    const double coreBass = std::max(lowBass, bassNote * 0.9);
    const double upperBass = bandPower({145, 210}, data);
    // Upper bass contributes only when lower-frequency energy is present.
    const double bass = coreBass + std::min(upperBass, coreBass * 1.35) * 0.2;
    // Compensate for bandwidth differences before testing dominance.
    const double reference =
        std::max(bandPower({155, 380}, data) * 2.3, bandPower({380, 760}, data) * 1.6);
    return responseFromPowers(bass, reference, state);
}

// Two-of-three confirmation unless both fast detectors agree on a strong attack.
float PulseAnalysis::confirm(float response, bool immediate) {
    history_[historyIndex_] = response;
    historyIndex_ = (historyIndex_ + 1) % history_.size();
    historyCount_ = std::min(historyCount_ + 1, history_.size());
    if (immediate)
        return response;
    if (historyCount_ == 2)
        return std::min(history_[0], history_[1]);
    if (historyCount_ < 3)
        return 0;
    const auto [low, high] = std::minmax({history_[0], history_[1], history_[2]});
    return history_[0] + history_[1] + history_[2] - low - high;
}
} // namespace cerise
