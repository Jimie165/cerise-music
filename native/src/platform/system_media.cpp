#include "platform/system_media.hpp"
#include <algorithm>
#include <chrono>
#include <print>
#include <shcore.h>
#include <systemmediatransportcontrolsinterop.h>
#include <windows.h>
// SMTC uses no DirectX math; avoid its compiler-specific SIMD headers in the SDK projection.
#define _XM_NO_INTRINSICS_
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Media.h>
#include <winrt/Windows.Storage.Streams.h>
#include <winrt/Windows.Storage.h>

namespace cerise {
namespace {
using namespace winrt::Windows::Media;
struct WindowCloser {
    void operator()(HWND window) const noexcept { DestroyWindow(window); }
};
struct Apartment {
    Apartment() { winrt::init_apartment(winrt::apartment_type::multi_threaded); }
    ~Apartment() { winrt::uninit_apartment(); }
};

void setWindowIcon(HWND window) {
    // Resource 1 in app_icon.rc. LoadIconW returns a shared handle.
    const auto icon = LoadIconW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1));
    if (!icon)
        return;
    // WM_SETICON passes the HICON through its LPARAM.
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast)
    const auto iconParameter = reinterpret_cast<LPARAM>(icon);
    SendMessageW(window, WM_SETICON, ICON_BIG, iconParameter);
    SendMessageW(window, WM_SETICON, ICON_SMALL, iconParameter);
}
} // namespace
struct SystemMedia::Impl {
    Apartment apartment;
    std::unique_ptr<std::remove_pointer_t<HWND>, WindowCloser> window{};
    SystemMediaTransportControls controls{nullptr};
    SystemMediaTransportControls::ButtonPressed_revoker buttons{};
    SystemMediaTransportControls::PlaybackPositionChangeRequested_revoker seek{};
    std::chrono::steady_clock::time_point last{};
    std::string state;
    explicit Impl(Emit emit) {
        // A hidden, core-owned HWND binds this process's single SMTC session; it is never shown.
        window.reset(CreateWindowExW(0, L"STATIC", L"Cerise Music", WS_OVERLAPPED, 0, 0, 0, 0,
                                     nullptr, nullptr, GetModuleHandleW(nullptr), nullptr));
        if (!window)
            throw Error("SYSTEM_MEDIA", "Cannot create system media endpoint");
        // The volume mixer can use the audio process's window icon.
        setWindowIcon(window.get());
        const auto factory = winrt::get_activation_factory<SystemMediaTransportControls,
                                                           ISystemMediaTransportControlsInterop>();
        winrt::check_hresult(factory->GetForWindow(window.get(),
                                                   winrt::guid_of<SystemMediaTransportControls>(),
                                                   winrt::put_abi(controls)));
        controls.IsPlayEnabled(true);
        controls.IsPauseEnabled(true);
        controls.IsNextEnabled(true);
        controls.IsPreviousEnabled(true);
        buttons = controls.ButtonPressed(
            winrt::auto_revoke,
            [emit](const auto&,
                   const SystemMediaTransportControlsButtonPressedEventArgs& args) noexcept {
                try {
                    switch (args.Button()) {
                    case SystemMediaTransportControlsButton::Play:
                        emit("smtc:play", nullptr);
                        break;
                    case SystemMediaTransportControlsButton::Pause:
                        emit("smtc:pause", nullptr);
                        break;
                    case SystemMediaTransportControlsButton::Next:
                        emit("smtc:next", nullptr);
                        break;
                    case SystemMediaTransportControlsButton::Previous:
                        emit("smtc:previous", nullptr);
                        break;
                    default:
                        break;
                    }
                } catch (const std::exception& error) {
                    std::fputs(error.what(), stderr);
                } catch (...) {
                    std::fputs("SMTC button callback failed\n", stderr);
                }
            });
        seek = controls.PlaybackPositionChangeRequested(
            winrt::auto_revoke,
            [emit](const auto&, const PlaybackPositionChangeRequestedEventArgs& args) noexcept {
                try {
                    emit("smtc:seek",
                         std::chrono::duration<double>(args.RequestedPlaybackPosition()).count());
                } catch (const std::exception& error) {
                    std::fputs(error.what(), stderr);
                } catch (...) {
                    std::fputs("SMTC seek callback failed\n", stderr);
                }
            });
    }
    ~Impl() {
        buttons.revoke();
        seek.revoke();
        try {
            controls.IsEnabled(false);
        } catch (...) {
            std::fputs("SMTC shutdown failed\n", stderr);
        }
    }
};
SystemMedia::SystemMedia(Emit emit) try : impl_(std::make_unique<Impl>(std::move(emit))) {
} catch (const winrt::hresult_error& error) {
    throw Error("SYSTEM_MEDIA", winrt::to_string(error.message()));
}
SystemMedia::~SystemMedia() = default;
void SystemMedia::metadata(const Json& item) try {
    const auto updater = impl_->controls.DisplayUpdater();
    updater.ClearAll();
    updater.Type(MediaPlaybackType::Music);
    const auto music = updater.MusicProperties();
    music.Title(winrt::to_hstring(item.value("title", "")));
    music.Artist(winrt::to_hstring(item.value("artist", "")));
    music.AlbumTitle(winrt::to_hstring(item.value("album", "")));
    if (item.value("cover_path", Json{}).is_string()) {
        const auto file = path(item["cover_path"]);
        if (file.is_absolute() && fs::is_regular_file(file)) {
            // The shell reads the artwork out of process and cannot open a file: URI under the
            // app's data directory, so hand it a stream over the file instead.
            using namespace winrt::Windows::Storage::Streams;
            const auto referenceFactory =
                winrt::get_activation_factory<RandomAccessStreamReference,
                                              IRandomAccessStreamReferenceStatics>();
            if (!referenceFactory)
                throw Error("SYSTEM_MEDIA", "Media artwork factories are unavailable");
            IRandomAccessStream stream{nullptr};
            winrt::check_hresult(CreateRandomAccessStreamOnFile(
                file.c_str(), static_cast<DWORD>(winrt::Windows::Storage::FileAccessMode::Read),
                winrt::guid_of<IRandomAccessStream>(), winrt::put_abi(stream)));
            updater.Thumbnail(referenceFactory.CreateFromStream(stream));
        }
    }
    updater.Update();
} catch (const winrt::hresult_error& error) {
    throw Error("SYSTEM_MEDIA", winrt::to_string(error.message()));
}
void SystemMedia::update(const Json& snapshot) try {
    const auto state = snapshot.at("status").get<std::string>();
    const auto now = std::chrono::steady_clock::now();
    if (state == impl_->state && now - impl_->last < std::chrono::milliseconds(500))
        return;
    impl_->last = now;
    impl_->state = state;
    const bool loaded = !snapshot.at("path").is_null();
    impl_->controls.IsEnabled(loaded);
    impl_->controls.PlaybackStatus(state == "playing" ? MediaPlaybackStatus::Playing
                                   : loaded           ? MediaPlaybackStatus::Paused
                                                      : MediaPlaybackStatus::Stopped);
    const auto duration =
        snapshot.at("duration").is_number() ? snapshot.at("duration").get<double>() : 0;
    if (duration <= 0)
        return;
    const auto time = [](double seconds) {
        return winrt::Windows::Foundation::TimeSpan(static_cast<std::int64_t>(seconds * 10000000));
    };
    const auto factory =
        winrt::get_activation_factory<SystemMediaTransportControlsTimelineProperties>();
    if (!factory)
        throw Error("SYSTEM_MEDIA", "Timeline factory is unavailable");
    const auto timeline =
        factory.ActivateInstance<SystemMediaTransportControlsTimelineProperties>();
    timeline.StartTime(time(0));
    timeline.MinSeekTime(time(0));
    timeline.EndTime(time(duration));
    timeline.MaxSeekTime(time(duration));
    timeline.Position(time(std::clamp(snapshot.at("position").get<double>(), 0.0, duration)));
    impl_->controls.UpdateTimelineProperties(timeline);
} catch (const winrt::hresult_error& error) {
    throw Error("SYSTEM_MEDIA", winrt::to_string(error.message()));
}
} // namespace cerise
