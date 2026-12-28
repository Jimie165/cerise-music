#include "audio/spatial_playback.hpp"
#include "core/common.hpp"
#include "core/ffmpeg.hpp"
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cwctype>
#include <print>
#include <thread>
// The WinRT projection includes DirectXMath, but audio playback does not use its intrinsics.
#define _XM_NO_INTRINSICS_
#include <windows.h>

#include <combaseapi.h>
#include <winrt/Windows.Devices.Enumeration.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Media.Audio.h>
#include <winrt/Windows.Media.Core.h>
#include <winrt/Windows.Media.Devices.h>
#include <winrt/Windows.Media.MediaProperties.h>
#include <winrt/Windows.Media.Playback.h>
#include <winrt/Windows.Storage.h>

namespace cerise {
namespace {
using namespace winrt::Windows::Media;
using namespace Playback;
using namespace std::chrono_literals;

template <typename Class, typename Interface = winrt::Windows::Foundation::IActivationFactory>
Interface activationFactory() {
    const auto factory = winrt::get_activation_factory<Class, Interface>();
    if (!factory)
        throw Error("DECODE", "Windows media activation factory unavailable");
    return factory;
}

struct Apartment {
    Apartment() { winrt::init_apartment(winrt::apartment_type::multi_threaded); }
    ~Apartment() { winrt::uninit_apartment(); }
};

SpatialPlayback::Mode activeMode(const winrt::hstring& device) {
    using Mode = SpatialPlayback::Mode;
    if (device.empty())
        return Mode::unavailable;
    const auto configuration = activationFactory<Audio::SpatialAudioDeviceConfiguration,
                                                 Audio::ISpatialAudioDeviceConfigurationStatics>()
                                   .GetForDeviceId(device);
    if (!configuration)
        return Mode::off;
    const auto format = configuration.ActiveSpatialAudioFormat();
    const auto subtypes = activationFactory<Audio::SpatialAudioFormatSubtype,
                                            Audio::ISpatialAudioFormatSubtypeStatics>();
    if (format == subtypes.DolbyAtmosForHeadphones())
        return Mode::atmosHeadphones;
    if (format == subtypes.DolbyAtmosForHomeTheater() || format == subtypes.DolbyAtmosForSpeakers())
        return Mode::atmosSpeakers;
    if (format == subtypes.WindowsSonic())
        return Mode::sonic;
    if (format == subtypes.DTSHeadphoneX())
        return Mode::dts;
    return Mode::off;
}

winrt::hstring defaultDevice() {
    return activationFactory<Devices::MediaDevice, Devices::IMediaDeviceStatics>()
        .GetDefaultAudioRenderId(Devices::AudioDeviceRole::Default);
}

std::wstring lower(std::wstring id) {
    std::ranges::transform(id, id.begin(),
                           [](wchar_t c) { return static_cast<wchar_t>(std::towlower(c)); });
    return id;
}

winrt::Windows::Devices::Enumeration::DeviceInformation findDevice(const std::wstring& endpoint) {
    using namespace winrt::Windows::Devices::Enumeration;
    const auto selector = activationFactory<Devices::MediaDevice, Devices::IMediaDeviceStatics>()
                              .GetAudioRenderSelector();
    const auto enumeration =
        activationFactory<DeviceInformation, IDeviceInformationStatics>().FindAllAsync(selector);
    if (!enumeration)
        return nullptr;
    const auto devices = enumeration.get();
    const auto match = lower(endpoint);
    for (const auto& device : devices) {
        if (lower(std::wstring(device.Id())).find(match) == std::wstring::npos)
            continue;
        return device;
    }
    return nullptr;
}

fs::path spatialDirectory() { return fs::temp_directory_path() / L"CeriseMusic-Atmos"; }

struct OutputCloser {
    void operator()(AVFormatContext* output) const noexcept {
        avio_closep(&output->pb);
        avformat_free_context(output);
    }
};

// Windows can report IsSpatial() and immediately reach EOF on fragmented M4A.
// Give it a flat sample table without decoding or changing the JOC packets.
struct LocalSpatialSource {
    std::atomic_bool cancelled{false};
    winrt::file_handle lease;
    fs::path temporary;
    ~LocalSpatialSource() {
        std::error_code error;
        if (!temporary.empty() && !fs::remove(temporary, error) && error)
            std::fputs("[audio-spatial] Failed to remove temporary audio file\n", stderr);
    }

    fs::path prepare(const std::string& input) {
        const auto format = openMedia(
            input, {[](void* opaque) -> int {
                        return static_cast<LocalSpatialSource*>(opaque)->cancelled.load() ? 1 : 0;
                    },
                    this});
        const int index = av_find_best_stream(format.get(), AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
        avChecked(index);
        const auto* stream = format->streams[index];
        // Ordinary M4A already has a sample count. Fragmented M4A and raw EC-3 do not.
        if (stream->nb_frames > 0)
            return path(input);

        std::error_code error;
        const auto directory = spatialDirectory();
        fs::create_directories(directory, error);
        if (error)
            throw Error("FILESYSTEM", error.message());
        GUID id{};
        winrt::check_hresult(CoCreateGuid(&id));
        const auto name = std::wstring(winrt::to_hstring(winrt::guid{id}));
        // A second running core must not sweep a file that is still being written or played.
        lease.attach(CreateFileW((directory / (name + L".lock")).c_str(), DELETE, 0, nullptr,
                                 CREATE_NEW, FILE_FLAG_DELETE_ON_CLOSE, nullptr));
        if (!lease)
            winrt::throw_last_error();
        temporary = directory / (name + L".m4a");
        std::unique_ptr<AVFormatContext, OutputCloser> output;
        avChecked(avformat_alloc_output_context2(std::out_ptr(output), nullptr, "mp4", nullptr));
        auto* track = avformat_new_stream(output.get(), nullptr);
        if (!track)
            throw std::bad_alloc();
        avChecked(avcodec_parameters_copy(track->codecpar, stream->codecpar));
        track->time_base = stream->time_base;
        avChecked(avio_open(&output->pb, utf8(temporary).c_str(), AVIO_FLAG_WRITE));
        avChecked(avformat_write_header(output.get(), nullptr));
        const auto freePacket = [](AVPacket* p) { av_packet_free(&p); };
        const std::unique_ptr<AVPacket, decltype(freePacket)> packet(av_packet_alloc());
        if (!packet)
            throw std::bad_alloc();
        for (;;) {
            if (cancelled.load())
                throw winrt::hresult_canceled();
            const int status = av_read_frame(format.get(), packet.get());
            if (status == AVERROR_EOF)
                break;
            avChecked(status);
            if (packet->stream_index == index) {
                packet->stream_index = track->index;
                av_packet_rescale_ts(packet.get(), stream->time_base, track->time_base);
                avChecked(av_write_frame(output.get(), packet.get()));
            }
            av_packet_unref(packet.get());
        }
        avChecked(av_write_trailer(output.get()));
        avChecked(avio_closep(&output->pb));
        return temporary;
    }
};

using LocalFile = winrt::Windows::Foundation::IAsyncOperation<winrt::Windows::Storage::StorageFile>;

// The coroutine owns the file until I/O stops, even when a skip destroys the player.
LocalFile prepareFile(std::shared_ptr<LocalSpatialSource> local, std::string input) {
    co_await winrt::resume_background();
    using namespace winrt::Windows::Storage;
    const auto file = local->prepare(input);
    if (local->cancelled.load())
        throw winrt::hresult_canceled();
    co_return co_await activationFactory<StorageFile, IStorageFileStatics>().GetFileFromPathAsync(
        file.native());
}

void playbackCall(auto operation) {
    try {
        operation();
    } catch (const winrt::hresult_error& error) {
        throw Error("DECODE", winrt::to_string(error.message()));
    }
}
} // namespace

struct SpatialPlayback::State {
    Apartment apartment;
    std::shared_ptr<LocalSpatialSource> local;
    LocalFile pending{nullptr};
    bool opening = false;
    MediaPlayer player{activationFactory<MediaPlayer>().ActivateInstance<MediaPlayer>()};
    MediaPlaybackSession session{player.PlaybackSession()};
    MediaPlaybackItem item{nullptr};
    struct Events {
        std::atomic_bool opened{false}, failed{false}, ended{false}, seeking{false};
    };
    std::shared_ptr<Events> events = std::make_shared<Events>();
    MediaPlayer::MediaOpened_revoker opened{};
    MediaPlayer::MediaFailed_revoker failed{};
    MediaPlayer::MediaEnded_revoker ended{};
    MediaPlaybackSession::SeekCompleted_revoker sought{};
    std::chrono::steady_clock::time_point last{}, openDeadline{};
    double position = 0, listened = 0, duration = 0;
    Mode openedMode = Mode::off;
    bool active = true;
    bool running = false;
};

SpatialPlayback::SpatialPlayback() : state_(std::make_unique<State>()) {}
SpatialPlayback::~SpatialPlayback() {
    if (state_->local)
        state_->local->cancelled.store(true);
    try {
        state_->player.Close();
    } catch (const winrt::hresult_error&) {
        std::fputs("[audio-spatial] Failed to close the Windows media player\n", stderr);
    }
}
void SpatialPlayback::cleanupTemporaryFiles() {
    try {
        const auto directory = spatialDirectory();
        if (!fs::exists(directory) ||
            (GetFileAttributesW(directory.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT))
            return;
        for (const auto& entry : fs::directory_iterator(directory)) {
            const auto& file = entry.path();
            const auto stem = file.stem().native();
            GUID id{};
            if (file.extension() != L".m4a" || stem.size() != 38 || stem.front() != L'{' ||
                FAILED(CLSIDFromString(stem.c_str(), &id)) || !entry.is_regular_file() ||
                fs::exists(fs::path(file).replace_extension(L".lock")))
                continue;
            std::error_code error;
            fs::remove(file, error);
            if (error)
                std::println(stderr, "[audio-spatial] {}", error.message());
        }
    } catch (const fs::filesystem_error& error) {
        std::println(stderr, "[audio-spatial] {}", error.what());
    }
}
SpatialPlayback::Mode SpatialPlayback::mode(const std::wstring& endpoint) {
    try {
        const Apartment apartment;
        if (endpoint.empty())
            return activeMode(defaultDevice());
        const auto device = findDevice(endpoint);
        if (device)
            return activeMode(device.Id());
    } catch (const winrt::hresult_error& error) {
        std::println(stderr, "[audio-spatial] {}", winrt::to_string(error.message()));
    } catch (const Error& error) {
        std::println(stderr, "[audio-spatial] {}", error.what());
    }
    return Mode::unavailable;
}

std::unique_ptr<SpatialPlayback> SpatialPlayback::open(const std::string& input,
                                                       const std::wstring& endpoint,
                                                       double position, float volume,
                                                       bool waitForReady) {
    try {
        auto playback = std::make_unique<SpatialPlayback>();
        auto& s = *playback->state_;
        if (endpoint.empty()) {
            s.openedMode = activeMode(defaultDevice());
            if (!supportsAtmos(s.openedMode))
                return nullptr;
        } else {
            const auto device = findDevice(endpoint);
            if (!device)
                return nullptr;
            s.openedMode = activeMode(device.Id());
            if (!supportsAtmos(s.openedMode))
                return nullptr;
            s.player.AudioDevice(device);
        }
        s.player.CommandManager().IsEnabled(false);
        s.player.Volume(volume);
        s.opened = s.player.MediaOpened(winrt::auto_revoke, [events = s.events](auto&&, auto&&) {
            events->opened.store(true);
        });
        s.failed = s.player.MediaFailed(winrt::auto_revoke, [events = s.events](auto&&, auto&&) {
            events->failed.store(true);
        });
        s.ended = s.player.MediaEnded(
            winrt::auto_revoke, [events = s.events](auto&&, auto&&) { events->ended.store(true); });
        s.sought = s.session.SeekCompleted(winrt::auto_revoke, [events = s.events](auto&&, auto&&) {
            events->seeking.store(false);
        });
        using namespace winrt::Windows::Foundation;
        if (!loopbackStream(input)) {
            s.local = std::make_shared<LocalSpatialSource>();
            s.position = position;
            s.opening = true;
            s.active = false;
            s.pending = prepareFile(s.local, input);
            return playback;
        }
        const auto sources = activationFactory<Core::MediaSource, Core::IMediaSourceStatics>();
        const auto uri =
            activationFactory<Uri, IUriRuntimeClassFactory>().CreateUri(winrt::to_hstring(input));
        const auto source = sources.CreateFromUri(uri);
        s.item = activationFactory<MediaPlaybackItem, IMediaPlaybackItemFactory>().Create(source);
        s.player.Source(s.item);
        s.openDeadline = std::chrono::steady_clock::now() + (waitForReady ? 4s : 15s);
        if (waitForReady) {
            auto status = playback->openingStatus();
            while (status == Status::buffering) {
                std::this_thread::sleep_for(5ms);
                status = playback->openingStatus();
            }
            if (status != Status::ready)
                return nullptr;
            if (position > 0)
                playback->seek(position);
        }
        return playback;
    } catch (const winrt::hresult_error& error) {
        std::println(stderr, "[audio-spatial] {}", winrt::to_string(error.message()));
        return nullptr;
    } catch (const Error& error) {
        std::println(stderr, "[audio-spatial] {}", error.what());
        return nullptr;
    }
}

SpatialPlayback::Status SpatialPlayback::openingStatus() {
    auto& s = *state_;
    if (s.events->failed.load())
        return Status::failed;
    try {
        if (s.pending) {
            if (s.pending.Status() == winrt::Windows::Foundation::AsyncStatus::Started)
                return Status::buffering;
            const auto file = s.pending.GetResults();
            s.pending = nullptr;
            const auto source = activationFactory<Core::MediaSource, Core::IMediaSourceStatics>()
                                    .CreateFromStorageFile(file);
            s.item =
                activationFactory<MediaPlaybackItem, IMediaPlaybackItemFactory>().Create(source);
            s.player.Source(s.item);
            s.openDeadline = std::chrono::steady_clock::now() + 15s;
        }
        if (!s.events->opened.load())
            return std::chrono::steady_clock::now() < s.openDeadline ? Status::buffering
                                                                     : Status::failed;
        if (!s.item)
            return Status::ready;
        const auto tracks = s.item.AudioTracks();
        const auto selected = tracks.SelectedIndex();
        if (tracks.Size() == 0 || !tracks.GetAt(static_cast<unsigned>(std::max(0, selected)))
                                       .GetEncodingProperties()
                                       .IsSpatial()) {
            s.events->failed.store(true);
            return Status::failed;
        }
        s.last = std::chrono::steady_clock::now();
        s.duration = std::chrono::duration<double>(s.session.NaturalDuration()).count();
        s.item = nullptr;
        if (s.opening) {
            s.opening = false;
            s.active = true;
            if (s.position > 0) {
                s.events->seeking.store(true);
                s.session.Position(std::chrono::duration_cast<winrt::Windows::Foundation::TimeSpan>(
                    std::chrono::duration<double>(s.position)));
            }
            if (s.running)
                s.player.Play();
        }
        return Status::ready;
    } catch (const winrt::hresult_error& error) {
        std::println(stderr, "[audio-spatial] {}", winrt::to_string(error.message()));
    } catch (const Error& error) {
        std::println(stderr, "[audio-spatial] {}", error.what());
    }
    s.events->failed.store(true);
    return Status::failed;
}

void SpatialPlayback::play() {
    if (!state_->opening)
        playbackCall([&] { state_->player.Play(); });
    state_->running = true;
    state_->last = std::chrono::steady_clock::now();
}
void SpatialPlayback::pause() {
    update();
    if (!state_->opening)
        playbackCall([&] { state_->player.Pause(); });
    state_->running = false;
}
void SpatialPlayback::seek(double seconds) {
    if (state_->opening) {
        state_->position = seconds;
        return;
    }
    update();
    auto& s = *state_;
    s.events->ended.store(false);
    s.events->seeking.store(true);
    try {
        playbackCall([&] {
            s.session.Position(std::chrono::duration_cast<winrt::Windows::Foundation::TimeSpan>(
                std::chrono::duration<double>(seconds)));
        });
    } catch (...) {
        s.events->seeking.store(false);
        throw;
    }
    s.position = seconds;
    s.last = std::chrono::steady_clock::now();
}
void SpatialPlayback::volume(float value) {
    playbackCall([&] { state_->player.Volume(value); });
}
void SpatialPlayback::rampVolume(float value) {
    playbackCall([&] {
        const auto start = state_->player.Volume();
        if (std::abs(start - value) < 0.01) {
            state_->player.Volume(value);
            return;
        }
        for (int step = 1; step <= 4; ++step) {
            std::this_thread::sleep_for(5ms);
            state_->player.Volume(std::lerp(start, static_cast<double>(value), step / 4.0));
        }
    });
}

SpatialPlayback::Status SpatialPlayback::update() {
    auto& s = *state_;
    if (s.events->failed.load())
        return Status::failed;
    if (s.opening) {
        const auto status = openingStatus();
        if (status != Status::ready)
            return status;
    }
    const auto now = std::chrono::steady_clock::now();
    try {
        if (!s.events->seeking.load()) {
            const auto next = std::chrono::duration<double>(s.session.Position()).count();
            const auto elapsed = std::chrono::duration<double>(now - s.last).count();
            const auto delta = next - s.position;
            if (s.running && delta > 0)
                s.listened += std::min(delta, elapsed);
            s.position = next;
        }
        s.last = now;
        if (s.events->ended.load())
            return Status::ended;
        const auto status = s.session.PlaybackState();
        return status == MediaPlaybackState::Buffering || status == MediaPlaybackState::Opening ||
                       s.events->seeking.load()
                   ? Status::buffering
                   : Status::ready;
    } catch (const winrt::hresult_error& error) {
        std::println(stderr, "[audio-spatial] {}", winrt::to_string(error.message()));
        return Status::failed;
    } catch (const Error& error) {
        std::println(stderr, "[audio-spatial] {}", error.what());
        return Status::failed;
    }
}
double SpatialPlayback::position() const { return state_->position; }
double SpatialPlayback::duration() const { return state_->duration; }
std::int64_t SpatialPlayback::listenedMs() const { return std::llround(state_->listened * 1000); }
SpatialPlayback::Mode SpatialPlayback::openedMode() const { return state_->openedMode; }
bool SpatialPlayback::atmosActive() const { return state_->active; }
} // namespace cerise
