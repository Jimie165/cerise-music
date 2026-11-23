#include "audio/spatial_playback.hpp"
#include "core/common.hpp"
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cwctype>
#include <print>
#include <thread>
// The WinRT projection includes DirectXMath, but audio playback does not use its intrinsics.
#define _XM_NO_INTRINSICS_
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

bool atmosEnabled(const winrt::hstring& device) {
    if (device.empty())
        return false;
    const auto configuration = activationFactory<Audio::SpatialAudioDeviceConfiguration,
                                                 Audio::ISpatialAudioDeviceConfigurationStatics>()
                                   .GetForDeviceId(device);
    if (!configuration)
        return false;
    const auto format = configuration.ActiveSpatialAudioFormat();
    const auto subtypes = activationFactory<Audio::SpatialAudioFormatSubtype,
                                            Audio::ISpatialAudioFormatSubtypeStatics>();
    return format == subtypes.DolbyAtmosForHeadphones() ||
           format == subtypes.DolbyAtmosForHomeTheater() ||
           format == subtypes.DolbyAtmosForSpeakers();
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
    MediaPlayer player{activationFactory<MediaPlayer>().ActivateInstance<MediaPlayer>()};
    MediaPlaybackSession session{player.PlaybackSession()};
    MediaPlaybackItem item{nullptr};
    winrt::hstring device;
    struct Events {
        std::atomic_bool opened{false}, failed{false}, ended{false}, seeking{false};
    };
    std::shared_ptr<Events> events = std::make_shared<Events>();
    MediaPlayer::MediaOpened_revoker opened{};
    MediaPlayer::MediaFailed_revoker failed{};
    MediaPlayer::MediaEnded_revoker ended{};
    MediaPlaybackSession::SeekCompleted_revoker sought{};
    std::chrono::steady_clock::time_point last{}, nextFormatCheck{}, openDeadline{};
    double position = 0, listened = 0, duration = 0;
    bool active = true;
    bool running = false;
};

SpatialPlayback::SpatialPlayback() : state_(std::make_unique<State>()) {}
SpatialPlayback::~SpatialPlayback() {
    try {
        state_->player.Close();
    } catch (const winrt::hresult_error&) {
        std::fputs("[audio-spatial] Failed to close the Windows media player\n", stderr);
    }
}
std::unique_ptr<SpatialPlayback> SpatialPlayback::open(const std::string& input,
                                                       const std::wstring& endpoint,
                                                       double position, float volume,
                                                       bool waitForReady) {
    try {
        auto playback = std::make_unique<SpatialPlayback>();
        auto& s = *playback->state_;
        if (endpoint.empty()) {
            if (!atmosEnabled(defaultDevice()))
                return nullptr;
        } else {
            using namespace winrt::Windows::Devices::Enumeration;
            const auto selector =
                activationFactory<Devices::MediaDevice, Devices::IMediaDeviceStatics>()
                    .GetAudioRenderSelector();
            const auto enumeration =
                activationFactory<DeviceInformation, IDeviceInformationStatics>().FindAllAsync(
                    selector);
            if (!enumeration)
                return nullptr;
            const auto devices = enumeration.get();
            const auto match = lower(endpoint);
            for (const auto& device : devices) {
                if (lower(std::wstring(device.Id())).find(match) == std::wstring::npos)
                    continue;
                s.device = device.Id();
                if (!atmosEnabled(s.device))
                    return nullptr;
                s.player.AudioDevice(device);
                break;
            }
            if (s.device.empty())
                return nullptr;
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
        using namespace winrt::Windows::Storage;
        const auto sources = activationFactory<Core::MediaSource, Core::IMediaSourceStatics>();
        Core::MediaSource source{nullptr};
        if (loopbackStream(input)) {
            const auto uri = activationFactory<Uri, IUriRuntimeClassFactory>().CreateUri(
                winrt::to_hstring(input));
            source = sources.CreateFromUri(uri);
        } else {
            const auto file =
                activationFactory<StorageFile, IStorageFileStatics>().GetFileFromPathAsync(
                    path(input).native());
            if (!file)
                return nullptr;
            source = sources.CreateFromStorageFile(file.get());
        }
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
    if (!s.events->opened.load())
        return std::chrono::steady_clock::now() < s.openDeadline ? Status::buffering
                                                                 : Status::failed;
    try {
        if (!s.item)
            return Status::ready;
        const auto tracks = s.item.AudioTracks();
        const auto selected = tracks.SelectedIndex();
        if (tracks.Size() == 0 || !tracks.GetAt(static_cast<unsigned>(std::max(0, selected)))
                                       .GetEncodingProperties()
                                       .IsSpatial())
            return Status::failed;
        s.last = std::chrono::steady_clock::now();
        s.duration = std::chrono::duration<double>(s.session.NaturalDuration()).count();
        s.item = nullptr;
        return Status::ready;
    } catch (const winrt::hresult_error& error) {
        std::println(stderr, "[audio-spatial] {}", winrt::to_string(error.message()));
        return Status::failed;
    }
}

void SpatialPlayback::play() {
    playbackCall([&] { state_->player.Play(); });
    state_->running = true;
    state_->last = std::chrono::steady_clock::now();
}
void SpatialPlayback::pause() {
    update();
    playbackCall([&] { state_->player.Pause(); });
    state_->running = false;
}
void SpatialPlayback::seek(double seconds) {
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
    const auto now = std::chrono::steady_clock::now();
    try {
        if (now >= s.nextFormatCheck) {
            s.nextFormatCheck = now + 1s;
            s.active = atmosEnabled(s.device.empty() ? defaultDevice() : s.device);
        }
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
bool SpatialPlayback::atmosActive() const { return state_->active; }
} // namespace cerise
