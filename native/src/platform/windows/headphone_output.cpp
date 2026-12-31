#include "platform/headphone_output.hpp"
#include "audio/headphone_buffer.hpp"
#define _XM_NO_INTRINSICS_
#include <array>
#include <future>
#include <mmdeviceapi.h>
#include <print>
#include <spatialaudioclient.h>
#include <windows.h>
#include <winrt/base.h>

#include <avrt.h>

namespace cerise {
namespace {
// FFmpeg's native 7.1 order differs from AudioObjectType bit order.
constexpr std::array speakers{AudioObjectType_FrontLeft,   AudioObjectType_FrontRight,
                              AudioObjectType_FrontCenter, AudioObjectType_LowFrequency,
                              AudioObjectType_BackLeft,    AudioObjectType_BackRight,
                              AudioObjectType_SideLeft,    AudioObjectType_SideRight};
struct Apartment {
    Apartment() { winrt::init_apartment(winrt::apartment_type::multi_threaded); }
    ~Apartment() { winrt::uninit_apartment(); }
};

struct AudioPriority {
    DWORD task = 0;
    HANDLE handle = AvSetMmThreadCharacteristicsW(L"Pro Audio", &task);
    AudioPriority() {
        if (!handle)
            std::println(stderr, "[audio-headphones] MMCSS registration failed: {}",
                         GetLastError());
    }
    ~AudioPriority() {
        if (handle && !AvRevertMmThreadCharacteristics(handle))
            std::fputs("[audio-headphones] Failed to release MMCSS task\n", stderr);
    }
};

void run(std::stop_token stop, const std::string& endpoint, unsigned mixRate,
         const HeadphoneOutput::Render& render, std::promise<bool>& ready, bool& started) {
    const Apartment apartment;
    using winrt::check_hresult;
    const auto devices = winrt::create_instance<IMMDeviceEnumerator>(__uuidof(MMDeviceEnumerator));
    winrt::com_ptr<IMMDevice> device;
    if (endpoint.empty())
        check_hresult(devices->GetDefaultAudioEndpoint(eRender, eConsole, device.put()));
    else
        check_hresult(devices->GetDevice(winrt::to_hstring(endpoint).c_str(), device.put()));
    winrt::com_ptr<ISpatialAudioClient> client;
    check_hresult(
        device->Activate(__uuidof(ISpatialAudioClient), CLSCTX_ALL, nullptr, client.put_void()));
    constexpr auto rate = HeadphoneBuffer::outputRate;
    const WAVEFORMATEX format{WAVE_FORMAT_IEEE_FLOAT, 1, rate, rate * 4, 4, 32, 0};
    UINT32 capacity = 0;
    check_hresult(client->GetMaxFrameCount(&format, &capacity));
    if (!capacity)
        throw winrt::hresult_error(E_BOUNDS);
    HeadphoneBuffer mix(mixRate, capacity);
    const winrt::handle event{CreateEventW(nullptr, FALSE, FALSE, nullptr)};
    if (!event)
        winrt::throw_last_error();
    SpatialAudioObjectRenderStreamActivationParams params{};
    params.ObjectFormat = &format;
    for (const auto speaker : speakers)
        params.StaticObjectTypeMask |= speaker;
    params.Category = AudioCategory_Media;
    params.EventHandle = event.get();
    PROPVARIANT activation{};
    activation.vt = VT_BLOB;
    activation.blob = {sizeof(params), static_cast<BYTE*>(static_cast<void*>(&params))};
    winrt::com_ptr<ISpatialAudioObjectRenderStream> stream;
    check_hresult(client->ActivateSpatialAudioStream(
        &activation, __uuidof(ISpatialAudioObjectRenderStream), stream.put_void()));
    std::array<winrt::com_ptr<ISpatialAudioObject>, speakers.size()> objects;
    const AudioPriority priority;
    check_hresult(stream->Start());
    while (!stop.stop_requested()) {
        if (WaitForSingleObject(event.get(), 1000) != WAIT_OBJECT_0)
            throw winrt::hresult_error(HRESULT_FROM_WIN32(ERROR_TIMEOUT));
        UINT32 available = 0, count = 0;
        check_hresult(stream->BeginUpdatingAudioObjects(&available, &count));
        std::array<float*, speakers.size()> planes{};
        for (std::size_t c = 0; c < speakers.size(); ++c) {
            if (!objects[c])
                check_hresult(stream->ActivateSpatialAudioObject(speakers[c], objects[c].put()));
            BYTE* buffer = nullptr;
            UINT32 bytes = 0;
            check_hresult(objects[c]->GetBuffer(&buffer, &bytes));
            if (bytes < count * sizeof(float))
                throw winrt::hresult_error(E_BOUNDS);
            planes[c] = static_cast<float*>(static_cast<void*>(buffer));
        }
        mix.fill(planes, count, render);
        check_hresult(stream->EndUpdatingAudioObjects());
        if (!started) {
            ready.set_value(true);
            started = true;
        }
    }
    check_hresult(stream->Stop());
}
} // namespace

std::unique_ptr<HeadphoneOutput> HeadphoneOutput::open(std::string endpoint, unsigned mixRate,
                                                       Render render) {
    auto output = std::make_unique<HeadphoneOutput>();
    std::promise<bool> ready;
    auto result = ready.get_future();
    output->thread_ =
        std::jthread([endpoint = std::move(endpoint), mixRate, render = std::move(render),
                      ready = std::move(ready), self = output.get()](std::stop_token stop) mutable {
            bool started = false;
            try {
                run(stop, endpoint, mixRate, render, ready, started);
            } catch (const winrt::hresult_error& error) {
                std::println(stderr, "[audio-headphones] {}", winrt::to_string(error.message()));
            } catch (const std::exception& error) {
                std::println(stderr, "[audio-headphones] {}", error.what());
            }
            if (!started)
                ready.set_value(false);
            else if (!stop.stop_requested())
                self->failed_.store(true);
        });
    if (!result.get())
        return nullptr;
    return output;
}
} // namespace cerise
