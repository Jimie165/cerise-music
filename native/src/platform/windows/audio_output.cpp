#include "platform/audio_output.hpp"
#include "platform/text.hpp"
#include <combaseapi.h>

namespace cerise {
bool managedOutput(const ma_context& context) { return context.backend == ma_backend_wasapi; }
void useSystemFormat(ma_device_config& config, bool followDefault) {
    config.wasapi.noAutoConvertSRC = MA_TRUE;
    config.wasapi.noAutoStreamRouting = !followDefault;
}
std::string outputEndpoint(const ma_device& device) {
    const std::wstring_view id = device.playback.pID->wasapi;
    return toUtf8(std::u16string(id.begin(), id.end())).value();
}
bool outputFormatChanged(ma_context& context, const ma_device_id* id, ma_uint32 rate,
                         ma_uint32 channels) {
    ma_device_info info{};
    const auto apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const auto result = ma_context_get_device_info(&context, ma_device_type_playback, id, &info);
    if (SUCCEEDED(apartment))
        CoUninitialize();
    if (result != MA_SUCCESS)
        return true;
    for (ma_uint32 i = 0; i < info.nativeDataFormatCount; ++i) {
        const auto& format = info.nativeDataFormats[i];
        if (!(format.flags & MA_DATA_FORMAT_FLAG_EXCLUSIVE_MODE))
            return format.sampleRate != rate || format.channels != channels;
    }
    return false;
}
} // namespace cerise
