#include "audio/audio_decoder.hpp"
#include "core/common.hpp"
#include "core/ffmpeg.hpp"
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <complex>
#include <cstdio>
#include <dml_provider_factory.h>
#include <fstream>
#include <future>
#include <iostream>
#include <numbers>
#include <onnxruntime_cxx_api.h>
#include <onnxruntime_session_options_config_keys.h>
#include <optional>
#include <print>
#include <ranges>
#include <thread>
#include <utility>
#include <windows.h>

#include <d3dkmthk.h>
#include <dwmapi.h>

extern "C" {
#include <libavutil/tx.h>
}

namespace cerise {
namespace {
class Spectrum {
    AVTXContext* context_ = nullptr;
    av_tx_fn transform_ = nullptr;
    std::vector<float> input_, window_;
    std::vector<AVComplexFloat> output_;

  public:
    explicit Spectrum(int size)
        : input_(static_cast<std::size_t>(size)), window_(input_.size()),
          output_(input_.size() / 2 + 1) {
        const float scale = 1;
        avChecked(
            av_tx_init(&context_, &transform_, AV_TX_FLOAT_RDFT, 0, size, &scale, AV_TX_UNALIGNED));
        for (auto [i, coefficient] : window_ | std::views::enumerate)
            coefficient = static_cast<float>(
                0.5 - 0.5 * std::cos(2 * std::numbers::pi * static_cast<double>(i) / size));
    }
    ~Spectrum() { av_tx_uninit(&context_); }
    Spectrum(const Spectrum&) = delete;
    Spectrum& operator=(const Spectrum&) = delete;
    std::span<const AVComplexFloat> run(const std::vector<float>& signal, int frame, int hop,
                                        int channel, int channels) {
        const auto length = static_cast<int>(signal.size() / static_cast<std::size_t>(channels));
        const auto first = frame * hop - static_cast<int>(input_.size() / 2);
        const auto stride = static_cast<std::size_t>(channels);
        const auto offset = static_cast<std::size_t>(channel);
        if (first >= 0 && first + static_cast<int>(input_.size()) <= length) {
            const auto* samples = signal.data() + static_cast<std::size_t>(first) * stride + offset;
            for (std::size_t i = 0; i < input_.size(); ++i)
                input_[i] = samples[i * stride] * window_[i];
        } else {
            // Reflect padding matches the ONNX preprocessing contract at the edges.
            for (std::size_t i = 0; i < input_.size(); ++i) {
                auto position = first + static_cast<int>(i);
                while (position < 0 || position >= length)
                    position = position < 0 ? -position : 2 * length - 2 - position;
                input_[i] =
                    signal[static_cast<std::size_t>(position) * stride + offset] * window_[i];
            }
        }
        transform_(context_, output_.data(), input_.data(), sizeof(float));
        return output_;
    }
};
std::vector<float> samples(const std::string& file, int rate, double start, double seconds) {
    AudioDecoder decoder(file, rate);
    decoder.seek(start);
    std::vector<float> result;
    const auto limit = static_cast<std::size_t>(seconds * rate) * 2;
    while (result.size() < limit) {
        const auto block = decoder.read();
        if (block.empty())
            break;
        const auto count = std::min(block.size(), limit - result.size());
        result.append_range(block.first(count));
    }
    if (result.size() < static_cast<std::size_t>(rate) * 4)
        throw Error("ANALYSIS", "Insufficient decoded context");
    return result;
}
Ort::SessionOptions analysisOptions() {
    Ort::SessionOptions options;
    // DirectML sessions also run operators on the CPU when needed.
    options.SetIntraOpNumThreads(2);
    options.SetExecutionMode(ORT_SEQUENTIAL);
    options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
    options.AddConfigEntry(kOrtSessionOptionsConfigAllowIntraOpSpinning, "0");
    return options;
}
std::optional<DWM_FRAME_COUNT> lateDesktopFrames() {
    DWM_TIMING_INFO timing{.cbSize = sizeof(DWM_TIMING_INFO)};
    if (FAILED(DwmGetCompositionTimingInfo(nullptr, &timing)))
        return std::nullopt;
    return timing.cFramesLate;
}
struct Network {
    Ort::Session session{nullptr};
    bool gpu = false;
    double scheduledSeconds = 0;
    int runs = 0;
    double secondsPerRun() const { return runs ? scheduledSeconds / runs : 0; }
};
// Prefers the high-performance GPU through DirectML; the CPU serves machines without a usable
// D3D12 device. Fixed batch/window sizes let DirectML compile static shapes.
Network network(Ort::Env& environment, const fs::path& file,
                std::initializer_list<std::pair<const char*, std::int64_t>> fixed) {
    try {
        auto options = analysisOptions();
        options.DisableMemPattern();
        for (const auto& [name, value] : fixed)
            options.AddFreeDimensionOverrideByName(name, value);
        const OrtDmlApi* dml = nullptr;
        Ort::ThrowOnError(Ort::GetApi().GetExecutionProviderApi(
            "DML", ORT_API_VERSION, static_cast<const void**>(static_cast<void*>(&dml))));
        OrtDmlDeviceOptions device{HighPerformance, Gpu};
        Ort::ThrowOnError(dml->SessionOptionsAppendExecutionProvider_DML2(options, &device));
        return {.session = {environment, file.c_str(), options}, .gpu = true};
    } catch (const Ort::Exception& error) {
        std::println(stderr, "DirectML unavailable for {}, using CPU: {}", utf8(file.filename()),
                     error.what());
    }
    return {.session = {environment, file.c_str(), analysisOptions()}, .gpu = false};
}
using MelWeights = std::array<std::vector<std::pair<std::size_t, float>>, 513>;
MelWeights melWeights(const fs::path& models) {
    std::vector<float> bank(513 * 128);
    std::ifstream bankFile(models / "mel-filterbank.bin", std::ios::binary);
    bankFile.read(static_cast<char*>(static_cast<void*>(bank.data())),
                  static_cast<std::streamsize>(bank.size() * sizeof(float)));
    if (!bankFile)
        throw Error("ANALYSIS", "Cannot read mel filterbank");
    MelWeights result;
    for (std::size_t bin = 0; bin < result.size(); ++bin)
        for (std::size_t band = 0; band < 128; ++band)
            if (const auto weight = bank[bin * 128 + band]; weight != 0)
                result[bin].emplace_back(band, weight);
    return result;
}
// Loaded once per process: building the DirectML sessions costs seconds of CPU per model.
struct Models {
    Ort::Env environment{ORT_LOGGING_LEVEL_ERROR, "cerise-automix"};
    MelWeights mel;
    Network beat, vocal;
    explicit Models(const fs::path& directory) : mel(melWeights(directory)) {
        // Compile the two independent sessions together. Inference remains serial.
        auto loading = std::async(std::launch::async, [&] {
            return network(environment, directory / "beat_this.onnx",
                           {{"windows", 1}, {"frames", 1500}});
        });
        vocal = network(environment, directory / "UVR-MDX-NET-Voc_FT.onnx", {{"batch_size", 1}});
        beat = loading.get();
    }
    // Both models and consecutive requests share the same GPU submission deadline.
    using Clock = std::chrono::steady_clock;
    Clock::time_point nextGpuRun{};
    std::optional<DWM_FRAME_COUNT> lateAtCompletion;
    std::vector<Ort::Value> run(Network& model, std::span<const char* const> inputs,
                                Ort::Value& input, std::span<const char* const> outputs) {
        using namespace std::chrono_literals;
        if (model.gpu) {
            std::this_thread::sleep_until(nextGpuRun);
            // Time spent preparing inputs or waiting for a request counts toward the pause.
            const auto limit = nextGpuRun + 250ms;
            while (lateAtCompletion && Clock::now() < limit) {
                const auto late = lateDesktopFrames();
                if (!late || *late <= *lateAtCompletion)
                    break;
                lateAtCompletion = late;
                std::this_thread::sleep_until(std::min(limit, Clock::now() + 50ms));
            }
        }
        const auto begin = Clock::now();
        auto result = model.session.Run(Ort::RunOptions{nullptr}, inputs.data(), &input,
                                        inputs.size(), outputs.data(), outputs.size());
        const auto end = Clock::now();
        if (model.gpu) {
            nextGpuRun = end + (end - begin) * 2;
            lateAtCompletion = lateDesktopFrames();
        }
        // Include the GPU yield even when the next request arrives after the deadline.
        model.scheduledSeconds +=
            std::chrono::duration<double>((model.gpu ? nextGpuRun : end) - begin).count();
        ++model.runs;
        return result;
    }
};
Json events(const std::vector<float>& logits, double start) {
    Json result = Json::array();
    std::vector<std::size_t> group;
    const auto flush = [&] {
        if (group.empty())
            return;
        double center = 0;
        for (const auto i : group)
            center += static_cast<double>(i);
        const auto index = group[group.size() / 2];
        result.push_back({{"time", start + center / static_cast<double>(group.size()) / 50},
                          {"probability", 1.0 / (1.0 + std::exp(-logits[index]))}});
        group.clear();
    };
    for (std::size_t i = 0; i < logits.size(); ++i) {
        const auto first = i > 3 ? i - 3 : 0;
        const auto last = std::min(logits.size(), i + 4);
        if (logits[i] > 0 &&
            logits[i] == std::ranges::max(std::span(logits).subspan(first, last - first))) {
            if (!group.empty() && i != group.back() + 1)
                flush();
            group.push_back(i);
        }
    }
    flush();
    return result;
}
void refineBeatOnsets(const std::vector<float>& mono, double start, double duration, Json& beats) {
    if (beats.empty())
        return;
    constexpr int fftSize = 512, hop = 88, rate = 22050;
    constexpr std::size_t highBin = (2000 * fftSize + rate - 1) / rate;
    constexpr double search = 0.035;
    // An impulsive attack rises fastest on the leading half of the centered Hann window.
    constexpr double fluxOffset = (fftSize / 4.0 - hop / 2.0) / rate;
    constexpr double step = static_cast<double>(hop) / rate;
    Spectrum fft(fftSize);
    struct Onset {
        float flux = 0, magnitude = 0;
    };
    std::vector<Onset> envelope(mono.size() / hop + 2);
    std::array<float, fftSize / 2 + 1> previous{};
    for (std::size_t i = 0; i < envelope.size(); ++i) {
        const auto spectrum = fft.run(mono, static_cast<int>(i), hop, 0, 1);
        auto& onset = envelope[i];
        for (std::size_t bin = 1; bin < spectrum.size(); ++bin) {
            const float weight = bin >= highBin ? 1.5F : 1.0F;
            const auto magnitude = weight * std::hypot(spectrum[bin].re, spectrum[bin].im);
            onset.flux += std::max(0.0F, magnitude - previous[bin]);
            onset.magnitude += magnitude;
            previous[bin] = magnitude;
        }
    }
    envelope.front().flux = 0;
    // Measure each beat's offset to a sharp local attack, then apply a single rigid median shift
    // only when the song shows a consistent global phase bias. Per-beat snapping adds grid jitter.
    std::vector<double> offsets;
    for (const auto& beat : beats) {
        if (beat.at("probability").get<double>() < 0.5)
            continue;
        const double time = beat.at("time");
        const double relative = time - start;
        const auto first =
            std::max(1, static_cast<int>(std::ceil((relative - search - fluxOffset) / step)));
        const auto last =
            std::min(static_cast<int>(envelope.size()) - 2,
                     static_cast<int>(std::floor((relative + search - fluxOffset) / step)));
        double sum = 0;
        float peak = 0;
        double refined = relative;
        for (int frame = first; frame <= last; ++frame) {
            const auto at = static_cast<std::size_t>(frame);
            const auto [flux, magnitude] = envelope[at];
            sum += flux;
            // Also require a sharp rise relative to the spectrum, to ignore steady tones and
            // swells.
            const double left = envelope[at - 1].flux, right = envelope[at + 1].flux;
            if (flux <= peak || flux < 0.05F * magnitude || flux <= left || flux < right)
                continue;
            const double offset = 0.5 * (left - right) / (left + right - 2 * flux);
            const double position = std::clamp((frame + offset) * step + fluxOffset, 0.0, duration);
            if (std::abs(position - relative) <= search) {
                peak = flux;
                refined = position;
            }
        }
        if (peak > 0 && peak * (last - first + 1.0) >= 2 * sum)
            offsets.push_back(refined - relative);
    }
    if (offsets.size() < 8)
        return;
    std::ranges::sort(offsets);
    const double q25 = offsets[offsets.size() / 4];
    const double q75 = offsets[(offsets.size() * 3) / 4];
    if (q75 - q25 > 0.015)
        return;
    const double shift = offsets[offsets.size() / 2];
    for (auto& beat : beats)
        beat["time"] = std::clamp(beat.at("time").get<double>() + shift, start, start + duration);
}
struct Range {
    double start, seconds;
};
// `beatsOnly` leaves out everything but the beats and downbeats.
Json analyze(const std::string& file, Models& models, Range range, bool beatsOnly = false) {
    const auto [start, seconds] = range;
    auto mono = samples(file, 22050, start, seconds);
    for (std::size_t i = 0; i < mono.size() / 2; ++i)
        mono[i] = (mono[i * 2] + mono[i * 2 + 1]) * 0.70710678F;
    mono.resize(mono.size() / 2);
    const double duration = static_cast<double>(mono.size()) / 22050;
    const auto frames = mono.size() / 441 + 1;
    const auto& melWeights = models.mel;
    std::vector<float> mel(frames * 128);
    constexpr int fftSize = 1024, rate = 22050;
    constexpr std::size_t lowFirst = (30 * fftSize + rate - 1) / rate,
                          lowLast = 180 * fftSize / rate;
    std::vector<double> lowRms(mono.size() / 2205);
    Spectrum fft(fftSize);
    for (std::size_t i = 0; i < frames; ++i) {
        const auto spectrum = fft.run(mono, static_cast<int>(i), 441, 0, 1);
        double lowPower = 0;
        for (std::size_t bin = 0; bin < spectrum.size(); ++bin) {
            const bool low = bin >= lowFirst && bin <= lowLast;
            if (melWeights[bin].empty() && !low)
                continue;
            const auto magnitude = std::hypot(spectrum[bin].re, spectrum[bin].im);
            const auto value = magnitude / 32;
            for (const auto& [band, weight] : melWeights[bin])
                mel[i * 128 + band] += value * weight;
            if (low)
                lowPower += static_cast<double>(magnitude) * magnitude;
        }
        if (i / 5 < lowRms.size())
            lowRms[i / 5] += lowPower;
        for (std::size_t band = 0; band < 128; ++band)
            mel[i * 128 + band] = std::log1p(1000 * mel[i * 128 + band]);
    }
    // Parseval for the one-sided spectrum and periodic Hann window (mean square 3/8).
    for (auto& power : lowRms)
        power = std::isfinite(power) ? std::sqrt(power * 16 / (5.0 * 3 * fftSize * fftSize)) : 0;
    // Low notes a semitone apart need a longer window than the beats. Counting only spectral
    // peaks keeps wide low bins from favoring the same few notes in every song.
    constexpr int pitchSize = 4096, pitchHop = rate / 5;
    constexpr std::size_t pitchFirst = (100 * pitchSize + rate - 1) / rate,
                          pitchLast = 2000 * pitchSize / rate;
    std::array<std::size_t, pitchLast + 1> pitchClass{};
    for (std::size_t bin = pitchFirst; bin <= pitchLast; ++bin) {
        const auto hz = static_cast<double>(bin) * rate / pitchSize;
        const auto note = std::lround(12 * std::log2(hz / 440) + 69);
        pitchClass[bin] = static_cast<std::size_t>(note % 12);
    }
    std::vector<std::array<double, 12>> chroma(static_cast<std::size_t>(duration));
    Spectrum pitchFft(pitchSize);
    for (std::size_t i = 0; i < chroma.size() * 5; ++i) {
        const auto spectrum = pitchFft.run(mono, static_cast<int>(i), pitchHop, 0, 1);
        const auto level = [&](std::size_t bin) {
            return std::hypot(spectrum[bin].re, spectrum[bin].im);
        };
        for (std::size_t bin = pitchFirst; bin <= pitchLast; ++bin)
            if (const auto peak = level(bin); peak > level(bin - 1) && peak >= level(bin + 1))
                chroma[i / 5][pitchClass[bin]] += peak;
    }
    for (auto& row : chroma) {
        double norm = 0;
        for (const auto value : row)
            norm += value * value;
        norm = std::sqrt(norm);
        for (auto& value : row)
            value = norm > 0 && std::isfinite(norm) ? value / norm : 0;
    }
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    std::array<std::vector<float>, 2> logits{std::vector<float>(frames),
                                             std::vector<float>(frames)};
    {
        std::vector<float> chunk(1500 * 128);
        const std::array<int64_t, 3> shape{1, 1500, 128};
        const std::array<const char*, 1> inputs{"spect"};
        const std::array<const char*, 2> outputs{"beat", "downbeat"};
        for (int first = -6; first < static_cast<int>(frames) - 6; first += 1488) {
            std::ranges::fill(chunk, 0.0F);
            for (int i = std::max(0, first); i < std::min(first + 1500, static_cast<int>(frames));
                 ++i)
                std::copy_n(mel.begin() + static_cast<std::ptrdiff_t>(i) * 128, 128,
                            chunk.begin() + static_cast<std::ptrdiff_t>(i - first) * 128);
            auto tensor = Ort::Value::CreateTensor<float>(memory, chunk.data(), chunk.size(),
                                                          shape.data(), shape.size());
            auto result = models.run(models.beat, inputs, tensor, outputs);
            for (std::size_t row = 0; row < 2; ++row) {
                if (result[row].GetTensorTypeAndShapeInfo().GetElementCount() != 1500)
                    throw Error("ANALYSIS", "Unexpected beat model output");
                const auto* values = result[row].GetTensorData<float>();
                for (int i = std::max(0, first + 6);
                     i < std::min(first + 1494, static_cast<int>(frames)); ++i)
                    logits[row][static_cast<std::size_t>(i)] = values[i - first];
            }
        }
    }
    Json rms = Json::array();
    for (std::size_t first = 0; first + 2205 <= mono.size(); first += 2205) {
        double power = 0;
        for (std::size_t i = first; i < first + 2205; ++i)
            power += mono[i] * mono[i];
        rms.push_back(std::sqrt(power / 2205));
    }
    // Pulse clarity per 100 ms: how strongly the onset envelope (rises in the 50 fps mel
    // spectrogram, less their 1 s average) repeats one beat (0.3-1 s) later, over 8 s around it.
    std::vector<double> onset(frames);
    for (std::size_t i = 1; i < frames; ++i)
        for (std::size_t band = 0; band < 128; ++band)
            onset[i] += std::max(0.0F, mel[i * 128 + band] - mel[(i - 1) * 128 + band]);
    std::vector<double> rise(frames);
    for (std::size_t i = 0; i < frames; ++i) {
        const auto lo = i > 25 ? i - 25 : 0, hi = std::min(frames, i + 25);
        double sum = 0;
        for (auto j = lo; j < hi; ++j)
            sum += onset[j];
        rise[i] = onset[i] - sum / static_cast<double>(hi - lo);
    }
    Json pulse = Json::array();
    for (std::size_t k = 0; k < rms.size(); ++k) {
        const auto centre = k * 5 + 2;
        const auto lo = centre > 200 ? centre - 200 : 0, hi = std::min(frames, centre + 200);
        if (hi - lo < 100) {
            pulse.push_back(0);
            continue;
        }
        double mean = 0;
        for (auto i = lo; i < hi; ++i)
            mean += rise[i] / static_cast<double>(hi - lo);
        double zero = 0;
        for (auto i = lo; i < hi; ++i)
            zero += (rise[i] - mean) * (rise[i] - mean);
        double best = 0;
        for (std::size_t lag = 15; lag <= 50; ++lag) {
            double sum = 0;
            for (auto i = lo; i + lag < hi; ++i)
                sum += (rise[i] - mean) * (rise[i + lag] - mean);
            best = std::max(best, zero > 0 ? sum / zero : 0);
        }
        pulse.push_back(std::clamp(best, 0.0, 1.0));
    }
    auto beats = events(logits[0], start);
    refineBeatOnsets(mono, start, duration, beats);
    auto downbeats = events(logits[1], start);
    for (auto& beat : downbeats) {
        double nearest = 1e10, position = beat.at("time");
        for (const auto& candidate : beats) {
            const double value = candidate.at("time");
            const double distance = std::abs(value - beat.at("time").get<double>());
            if (distance < nearest) {
                nearest = distance;
                position = value;
            }
        }
        if (nearest <= 0.15)
            beat["time"] = position;
        else
            beat["probability"] = 0;
    }
    if (beatsOnly)
        return {{"beats", beats}, {"downbeats", downbeats}};
    Json anchors = Json::array();
    for (const auto& beat : downbeats) {
        const double t = beat.at("time");
        if (t < start + 4 || t > start + duration - 4 || beat.at("probability").get<double>() < 0.7)
            continue;
        const int at = static_cast<int>((t - start) * 50);
        double novelty = 0;
        for (int band = 0; band < 128; ++band) {
            double before = 0, after = 0;
            for (int j = 0; j < 150; ++j) {
                before +=
                    mel[(static_cast<std::size_t>(at - 150) + static_cast<std::size_t>(j)) * 128 +
                        static_cast<std::size_t>(band)];
                after += mel[(static_cast<std::size_t>(at) + static_cast<std::size_t>(j)) * 128 +
                             static_cast<std::size_t>(band)];
            }
            novelty += std::abs(after - before) / 150;
        }
        anchors.push_back({{"time", t}, {"novelty", novelty / 128}});
    }
    return {{"version", 8},
            {"start", start},
            {"end", start + duration},
            {"valid_start", start + 2},
            {"valid_end", start + duration - 2},
            {"beats", beats},
            {"downbeats", downbeats},
            {"anchors", anchors},
            {"rms", rms},
            {"low_rms", std::move(lowRms)},
            {"chroma", std::move(chroma)},
            {"pulse", pulse}};
}

void separateVocals(const std::string& file, Models& models, Range voiceRange,
                    const std::string& edge, Json& analysis) {
    const auto stereo = samples(file, 44100, voiceRange.start, voiceRange.seconds);
    const auto count = stereo.size() / 2 / 1024 + 1;
    // Keep the original block alignment, peak normalization and global silence threshold.
    // Only the model runs are sparse. Reuse the edge energies before smoothing across the seam.
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const auto start = analysis.at("start").get<double>();
    const auto blocks = (count + 223) / 224;
    // The last block can be short and include trailing silence.
    const auto edgeBlocks = edge == "head" ? 2uz : 3uz;
    const auto split = blocks <= edgeBlocks || edge.empty() ? count
                       : edge == "head"                     ? edgeBlocks * 224
                                                            : (blocks - edgeBlocks) * 224;
    const bool resume = analysis.contains("partial_voice");
    std::vector<double> vocals(count), mixture(count);
    if (resume) {
        const auto& partial = analysis.at("partial_voice");
        partial.at("energy").get_to(vocals);
        if (vocals.size() != count || partial.at("edge") != edge || split == count)
            throw std::runtime_error("Invalid partial vocal analysis");
    }
    {
        Spectrum vocalFft(7680);
        std::vector<float> block(4 * 3072 * 256);
        float peak = 1e-9F;
        for (const auto value : stereo)
            peak = std::max(peak, std::abs(value));
        const auto scale = std::min(1.0F, 0.9F / peak);
        const std::array<int64_t, 4> shape{1, 4, 3072, 256};
        const std::array<const char*, 1> inputs{"input"}, outputs{"output"};
        for (int first = 0; first < static_cast<int>(count); first += 224) {
            const auto startFrame = static_cast<std::size_t>(first);
            const auto validFrames = std::min(224uz, count - startFrame);
            const bool onEdge =
                split == count || (edge == "head" ? startFrame < split : startFrame >= split);
            if (onEdge == resume) {
                // Only mixture power is needed for the global silence threshold. Skip
                // the context frames and the 12 MiB model tensor. Preserve the tensor's
                // accumulation order (real then imaginary, per channel).
                for (std::size_t j = 0; j < validFrames; ++j) {
                    auto& power = mixture[startFrame + j];
                    for (int channel = 0; channel < 2; ++channel) {
                        const auto spectrum =
                            vocalFft.run(stereo, first + static_cast<int>(j), 1024, channel, 2);
                        for (std::size_t bin = 3; bin < 3072; ++bin) {
                            const auto value = spectrum[bin].re * scale;
                            power += value * value;
                        }
                        for (std::size_t bin = 3; bin < 3072; ++bin) {
                            const auto value = spectrum[bin].im * scale;
                            power += value * value;
                        }
                    }
                }
                continue;
            }
            std::ranges::fill(block, 0.0F);
            for (int frame = 0; frame < 256; ++frame) {
                const int index = first - 16 + frame;
                if (index < 0 || index >= static_cast<int>(count))
                    continue;
                for (int channel = 0; channel < 2; ++channel) {
                    const auto spectrum = vocalFft.run(stereo, index, 1024, channel, 2);
                    for (std::size_t bin = 3; bin < 3072; ++bin) {
                        block[(static_cast<std::size_t>(channel) * 2 * 3072 + bin) * 256 +
                              static_cast<std::size_t>(frame)] = spectrum[bin].re * scale;
                        block[((static_cast<std::size_t>(channel) * 2 + 1) * 3072 + bin) * 256 +
                              static_cast<std::size_t>(frame)] = spectrum[bin].im * scale;
                    }
                }
            }
            for (std::size_t bin = 0; bin < 4 * 3072; ++bin) {
                const auto offset = bin * 256 + 16;
                for (std::size_t j = 0; j < validFrames; ++j)
                    mixture[startFrame + j] += block[offset + j] * block[offset + j];
            }
            auto tensor = Ort::Value::CreateTensor<float>(memory, block.data(), block.size(),
                                                          shape.data(), shape.size());
            auto result = models.run(models.vocal, inputs, tensor, outputs);
            if (result[0].GetTensorTypeAndShapeInfo().GetElementCount() != block.size())
                throw Error("ANALYSIS", "Unexpected vocal model output");
            const auto* values = result[0].GetTensorData<float>();
            for (std::size_t bin = 0; bin < 4 * 3072; ++bin) {
                const auto offset = bin * 256 + 16;
                for (std::size_t j = 0; j < validFrames; ++j) {
                    vocals[startFrame + j] += values[offset + j] * values[offset + j];
                }
            }
        }
    }
    std::vector<double> ratios(count);
    std::vector<double> smoothedV(count), smoothedM(count);
    for (std::size_t i = 0; i < count; ++i) {
        double v = 0, m = 0;
        for (auto j = i > 9 ? i - 9 : 0; j < std::min(count, i + 10); ++j) {
            v += vocals[j] / 19;
            m += mixture[j] / 19;
        }
        smoothedV[i] = v;
        smoothedM[i] = m;
    }
    const auto maxPower = std::ranges::max(smoothedM);
    for (std::size_t i = 0; i < count; ++i)
        ratios[i] = smoothedM[i] > std::max(maxPower * 0.01, 1e-9)
                        ? std::clamp(smoothedV[i] / smoothedM[i], 0.0, 1.0)
                        : 0;
    const double voiceEnd = voiceRange.start + static_cast<double>(stereo.size()) / (2.0 * 44100);
    Json voice = Json::array();
    for (std::size_t i = 0; i < analysis.at("rms").size(); ++i) {
        const double time = start + static_cast<double>(i) / 10;
        if (time < voiceRange.start || time >= voiceEnd) {
            voice.push_back(0);
            continue;
        }
        const auto at =
            std::min(static_cast<double>(count - 1), (time - voiceRange.start) * 44100 / 1024);
        const auto first = static_cast<std::size_t>(at), last = std::min(count - 1, first + 1);
        voice.push_back(ratios[first] +
                        (ratios[last] - ratios[first]) * (at - static_cast<double>(first)));
    }
    analysis["vocal_ratio"] = std::move(voice);
    analysis["voice_start"] = voiceRange.start;
    analysis["voice_end"] = std::min(voiceEnd, analysis.at("end").get<double>());
    if (!resume && split < count) {
        // The planner leaves a margin for interpolation and smoothing at this boundary.
        const double boundary = voiceRange.start + static_cast<double>(split) * 1024 / 44100;
        analysis["partial_voice"] = {
            {"edge", edge}, {"boundary", boundary}, {"energy", std::move(vocals)}};
    } else {
        analysis.erase("partial_voice");
    }
}
// Puts the beats from `from` up to the analyzed range in front of its own. Overlapping windows
// meet away from their edges, where the beat model lacks context.
void prependBeats(const std::string& file, Models& models, double from, Json& analysis) {
    constexpr double overlap = 10, window = 120;
    const auto start = analysis.at("start").get<double>();
    std::array<std::pair<const char*, Json>, 2> earlier{
        {{"beats", Json::array()}, {"downbeats", Json::array()}}};
    const auto append = [](Json& to, const Json& beats, double after) {
        for (const auto& beat : beats) {
            const auto time = beat.at("time").get<double>();
            // Both windows may place the beat at the seam, slightly apart.
            if (time >= after && (to.empty() || time - to.back().at("time").get<double>() > 0.15))
                to.push_back(beat);
        }
    };
    const auto first = from;
    const auto join = [&](const Json& part, double partStart) {
        const auto seam = partStart > first ? partStart + overlap / 2 : partStart;
        for (auto& [key, beats] : earlier) {
            while (!beats.empty() && beats.back().at("time").get<double>() >= seam)
                beats.erase(beats.size() - 1);
            append(beats, part.at(key), seam);
        }
    };
    while (from < start) {
        const auto seconds = std::min(window, start + overlap - from);
        join(analyze(file, models, {from, seconds}, true), from);
        from += seconds - overlap;
    }
    join(analysis, start);
    for (auto& [key, beats] : earlier)
        analysis[key] = std::move(beats);
}
} // namespace
} // namespace cerise

auto wmain(int argc, wchar_t* argv[]) -> int try {
    if (argc != 2)
        throw std::runtime_error("Usage: cerise-analyze models");
    // Yield CPU time to playback and foreground apps when they compete with analysis.
    if (!SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS))
        std::println(stderr, "Cannot lower analysis process priority: {}", GetLastError());
    // DirectML submits GPU work independently of the process's CPU priority.
    if (const auto status = D3DKMTSetProcessSchedulingPriorityClass(
            GetCurrentProcess(), D3DKMT_SCHEDULINGPRIORITYCLASS_IDLE);
        status != 0)
        std::println(stderr, "Cannot lower analysis GPU scheduling priority: {:#x}",
                     static_cast<unsigned long>(status));
    cerise::Models models{cerise::fs::path(argv[1])};
    // One request per stdin line, {"file", "start", "seconds", "voice_start", "voice_seconds",
    // "beats_start"}, where the beats may start before the rest of the analysis; one reply per
    // stdout line, {"result"} or {"error"}. The host closes stdin to end the process.
    for (std::string line; std::getline(std::cin, line);) {
        cerise::Json reply;
        try {
            const auto request = cerise::Json::parse(line);
            const auto file = request.at("file").get<std::string>();
            cerise::localFile(cerise::path(file));
            const cerise::Range range{request.at("start"), request.at("seconds")};
            const cerise::Range voice{request.at("voice_start"), request.at("voice_seconds")};
            const auto valid = [](const cerise::Range& value) {
                return std::isfinite(value.start) && std::isfinite(value.seconds) &&
                       value.start >= 0 && value.seconds >= 8 && value.seconds <= 120;
            };
            const double beatsStart = request.at("beats_start");
            if (!valid(range) || !valid(voice) || voice.start < range.start ||
                !(beatsStart >= 0 && beatsStart <= range.start) ||
                voice.start + voice.seconds > range.start + range.seconds + 1e-6)
                throw std::runtime_error("Invalid analysis range");
            const auto edge = request.value("edge", std::string{});
            auto result = request.contains("resume") ? request.at("resume")
                                                     : cerise::analyze(file, models, range);
            if (!request.contains("resume") && beatsStart < range.start)
                cerise::prependBeats(file, models, beatsStart, result);
            cerise::separateVocals(file, models, voice, edge, result);
            // Timing belongs to this worker, never to the cached track.
            reply = {{"result", std::move(result)},
                     {"beat_seconds", models.beat.secondsPerRun()},
                     {"vocal_seconds", models.vocal.secondsPerRun()}};
        } catch (const Ort::Exception&) {
            // A runtime failure may leave the DirectML device or session unusable. Exiting lets
            // the host start with fresh sessions, including the CPU fallback if no GPU is usable.
            throw;
        } catch (const std::exception& error) {
            reply = {{"error", error.what()}};
        }
        std::println("{}", reply.dump(-1, ' ', false, cerise::Json::error_handler_t::replace));
        std::fflush(stdout);
    }
    return 0;
} catch (const std::exception& error) {
    std::println(stderr, "{}", error.what());
    return 1;
}
