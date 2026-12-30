#include "audio/pulse_analysis.hpp"
#include "core/ffmpeg.hpp"
#include <algorithm>
#include <bit>
#include <cmath>

namespace cerise {
PulseAnalysis::PulseAnalysis(int sampleRate)
    : input_(std::bit_ceil((static_cast<unsigned>(sampleRate) + 29) / 30)),
      spectrum_(input_.size() / 2 + 1),
      binHz_(static_cast<float>(sampleRate) / static_cast<float>(input_.size())) {
    // Match the amplitude convention of a forward vDSP real FFT.
    constexpr float scale = 2;
    avChecked(av_tx_init(std::out_ptr(context_), &transform_, AV_TX_FLOAT_RDFT, 0,
                         static_cast<int>(input_.size()), &scale, AV_TX_UNALIGNED));
}

void PulseAnalysis::reset() { filled_ = 0; }

void PulseAnalysis::push(std::span<const float> samples, std::vector<Report>& reports) {
    for (const float sample : samples) {
        input_[filled_++] = std::isfinite(sample) ? sample : 0.0F;
        if (filled_ == input_.size()) {
            reports.push_back(report());
            filled_ = 0;
        }
    }
}

PulseAnalysis::Report PulseAnalysis::report() {
    transform_(context_.get(), spectrum_.data(), input_.data(), sizeof(float));
    Report bands{};
    double total = 0;
    for (std::size_t bin = 0; bin < spectrum_.size(); ++bin) {
        const auto [real, imaginary] = spectrum_[bin];
        const float power = real * real + imaginary * imaginary;
        total += power;
        // DC and Nyquist share the first packed bin in vDSP. Only count them in the total.
        const float hz = static_cast<float>(bin) * binHz_;
        if (hz >= 20 && hz < 24000 && bin + 1 < spectrum_.size())
            bands[hz < 300 ? 0 : hz < 3500 ? 1 : 2] += power;
    }
    if (total <= 1 || !std::isfinite(total))
        return {};
    const double level = 20 * std::log10(total) / 120;
    for (auto& band : bands)
        band = static_cast<float>(std::min(1.0, band / total * level));
    return bands;
}
} // namespace cerise
