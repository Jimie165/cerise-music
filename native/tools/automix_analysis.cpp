#include "audio/audio_decoder.hpp"
#include "core/common.hpp"
#include "core/ffmpeg.hpp"
#include <array>
#include <cmath>
#include <complex>
#include <dml_provider_factory.h>
#include <fstream>
#include <numbers>
#include <onnxruntime_cxx_api.h>
#include <onnxruntime_session_options_config_keys.h>
#include <print>
#include <utility>
#include <windows.h>

#include <d3dkmthk.h>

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
        for (std::size_t i = 0; i < window_.size(); ++i)
            window_[i] = static_cast<float>(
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
        result.insert(result.end(), block.begin(),
                      block.begin() + static_cast<std::ptrdiff_t>(count));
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
// Prefers the high-performance GPU through DirectML; the CPU serves machines without a usable
// D3D12 device. Fixed batch/window sizes let DirectML compile static shapes.
Ort::Session network(Ort::Env& environment, const fs::path& file,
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
        return {environment, file.c_str(), options};
    } catch (const Ort::Exception& error) {
        std::println(stderr, "DirectML unavailable for {}, using CPU: {}", utf8(file.filename()),
                     error.what());
    }
    return {environment, file.c_str(), analysisOptions()};
}
Json events(const std::vector<float>& logits, double start) {
    Json result = Json::array();
    std::vector<std::size_t> group;
    const auto flush = [&] {
        if (group.empty())
            return;
        double center = 0;
        for (auto i : group)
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
            logits[i] == *std::max_element(logits.begin() + static_cast<std::ptrdiff_t>(first),
                                           logits.begin() + static_cast<std::ptrdiff_t>(last))) {
            if (!group.empty() && i != group.back() + 1)
                flush();
            group.push_back(i);
        }
    }
    flush();
    return result;
}
Json analyze(const std::string& file, const fs::path& models, double start, double seconds) {
    auto mono = samples(file, 22050, start, seconds);
    for (std::size_t i = 0; i < mono.size() / 2; ++i)
        mono[i] = (mono[i * 2] + mono[i * 2 + 1]) * 0.70710678F;
    mono.resize(mono.size() / 2);
    const double duration = static_cast<double>(mono.size()) / 22050;
    const auto frames = mono.size() / 441 + 1;
    std::vector<float> bank(513 * 128);
    std::ifstream bankFile(models / "mel-filterbank.bin", std::ios::binary);
    bankFile.read(static_cast<char*>(static_cast<void*>(bank.data())),
                  static_cast<std::streamsize>(bank.size() * sizeof(float)));
    if (!bankFile)
        throw Error("ANALYSIS", "Cannot read mel filterbank");
    std::array<std::vector<std::pair<std::size_t, float>>, 513> melWeights;
    for (std::size_t bin = 0; bin < melWeights.size(); ++bin)
        for (std::size_t band = 0; band < 128; ++band)
            if (const auto weight = bank[bin * 128 + band]; weight != 0)
                melWeights[bin].emplace_back(band, weight);
    std::vector<float> mel(frames * 128);
    Spectrum fft(1024);
    for (std::size_t i = 0; i < frames; ++i) {
        const auto spectrum = fft.run(mono, static_cast<int>(i), 441, 0, 1);
        for (std::size_t bin = 0; bin < spectrum.size(); ++bin) {
            if (melWeights[bin].empty())
                continue;
            const auto value = std::hypot(spectrum[bin].re, spectrum[bin].im) / 32;
            for (const auto& [band, weight] : melWeights[bin])
                mel[i * 128 + band] += value * weight;
        }
        for (std::size_t band = 0; band < 128; ++band)
            mel[i * 128 + band] = std::log1p(1000 * mel[i * 128 + band]);
    }
    Ort::Env environment(ORT_LOGGING_LEVEL_ERROR, "cerise-automix");
    auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    std::array<std::vector<float>, 2> logits{std::vector<float>(frames),
                                             std::vector<float>(frames)};
    {
        auto model =
            network(environment, models / "beat_this.onnx", {{"windows", 1}, {"frames", 1500}});
        std::vector<float> chunk(1500 * 128);
        const std::array<int64_t, 3> shape{1, 1500, 128};
        const std::array<const char*, 1> inputs{"spect"};
        const std::array<const char*, 2> outputs{"beat", "downbeat"};
        for (int first = -6; first < static_cast<int>(frames) - 6; first += 1488) {
            std::fill(chunk.begin(), chunk.end(), 0.0F);
            for (int i = std::max(0, first); i < std::min(first + 1500, static_cast<int>(frames));
                 ++i)
                std::copy_n(mel.begin() + static_cast<std::ptrdiff_t>(i) * 128, 128,
                            chunk.begin() + static_cast<std::ptrdiff_t>(i - first) * 128);
            auto tensor = Ort::Value::CreateTensor<float>(memory, chunk.data(), chunk.size(),
                                                          shape.data(), shape.size());
            auto result =
                model.Run(Ort::RunOptions{nullptr}, inputs.data(), &tensor, 1, outputs.data(), 2);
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
    const auto beats = events(logits[0], start);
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
    auto stereo = samples(file, 44100, start, duration);
    const auto count = stereo.size() / 2 / 1024 + 1;
    std::vector<double> vocals(count), mixture(count);
    {
        auto model = network(environment, models / "UVR-MDX-NET-Voc_FT.onnx", {{"batch_size", 1}});
        Spectrum vocalFft(7680);
        std::vector<float> block(4 * 3072 * 256);
        float peak = 1e-9F;
        for (auto value : stereo)
            peak = std::max(peak, std::abs(value));
        const auto scale = std::min(1.0F, 0.9F / peak);
        const std::array<int64_t, 4> shape{1, 4, 3072, 256};
        const std::array<const char*, 1> inputs{"input"}, outputs{"output"};
        for (int first = 0; first < static_cast<int>(count); first += 224) {
            std::fill(block.begin(), block.end(), 0.0F);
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
            auto tensor = Ort::Value::CreateTensor<float>(memory, block.data(), block.size(),
                                                          shape.data(), shape.size());
            auto result =
                model.Run(Ort::RunOptions{nullptr}, inputs.data(), &tensor, 1, outputs.data(), 1);
            if (result[0].GetTensorTypeAndShapeInfo().GetElementCount() != block.size())
                throw Error("ANALYSIS", "Unexpected vocal model output");
            const auto* values = result[0].GetTensorData<float>();
            const auto startFrame = static_cast<std::size_t>(first);
            const auto validFrames = std::min<std::size_t>(224, count - startFrame);
            for (std::size_t bin = 0; bin < 4 * 3072; ++bin) {
                const auto offset = bin * 256 + 16;
                for (std::size_t j = 0; j < validFrames; ++j) {
                    vocals[startFrame + j] += values[offset + j] * values[offset + j];
                    mixture[startFrame + j] += block[offset + j] * block[offset + j];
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
    const auto maxPower = *std::max_element(smoothedM.begin(), smoothedM.end());
    for (std::size_t i = 0; i < count; ++i)
        ratios[i] = smoothedM[i] > std::max(maxPower * 0.01, 1e-9)
                        ? std::clamp(smoothedV[i] / smoothedM[i], 0.0, 1.0)
                        : 0;
    Json voice = Json::array();
    for (std::size_t i = 0; i < rms.size(); ++i) {
        const auto at =
            std::min(static_cast<double>(count - 1), static_cast<double>(i) * 4410 / 1024);
        const auto first = static_cast<std::size_t>(at), last = std::min(count - 1, first + 1);
        voice.push_back(ratios[first] +
                        (ratios[last] - ratios[first]) * (at - static_cast<double>(first)));
    }
    return {{"version", 2},
            {"start", start},
            {"end", start + duration},
            {"valid_start", start + 2},
            {"valid_end", start + duration - 2},
            {"beats", beats},
            {"downbeats", downbeats},
            {"anchors", anchors},
            {"rms", rms},
            {"pulse", pulse},
            {"vocal_ratio", voice}};
}
} // namespace
} // namespace cerise

auto wmain(int argc, wchar_t* argv[]) -> int try {
    if (argc != 5)
        throw std::runtime_error("Usage: cerise-analyze audio models start seconds");
    // Yield CPU time to playback and foreground apps when they compete with analysis.
    if (!SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS))
        std::println(stderr, "Cannot lower analysis process priority: {}", GetLastError());
    // DirectML submits GPU work independently of the process's CPU priority.
    if (const auto status = D3DKMTSetProcessSchedulingPriorityClass(
            GetCurrentProcess(), D3DKMT_SCHEDULINGPRIORITYCLASS_BELOW_NORMAL);
        status != 0)
        std::println(stderr, "Cannot lower analysis GPU scheduling priority: {:#x}",
                     static_cast<unsigned long>(status));
    const auto file = cerise::utf8(cerise::fs::path(argv[1]));
    cerise::localFile(cerise::path(file));
    const auto start = std::stod(argv[3]), seconds = std::stod(argv[4]);
    if (!std::isfinite(start) || !std::isfinite(seconds) || start < 0 || seconds < 8 ||
        seconds > 60)
        throw std::runtime_error("Invalid analysis range");
    std::println("{}", cerise::analyze(file, cerise::fs::path(argv[2]), start, seconds).dump());
    return 0;
} catch (const std::exception& error) {
    std::println(stderr, "{}", error.what());
    return 1;
}
