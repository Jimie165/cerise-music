#include "platform/audio_output.hpp"
#include <CoreAudio/CoreAudio.h>
#include <CoreFoundation/CoreFoundation.h>

namespace cerise {
namespace {
template <typename T>
bool property(AudioObjectID object, AudioObjectPropertySelector selector, T& value,
              UInt32 qualifierSize = 0, const void* qualifier = nullptr) {
    const AudioObjectPropertyAddress address{selector, kAudioObjectPropertyScopeGlobal,
                                             kAudioObjectPropertyElementMain};
    UInt32 size = sizeof(value);
    return AudioObjectGetPropertyData(object, &address, qualifierSize, qualifier, &size, &value) ==
           noErr;
}
AudioObjectID outputDevice(const ma_device_id* id) {
    AudioObjectID device = kAudioObjectUnknown;
    if (!id) {
        property(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultOutputDevice, device);
        return device;
    }
    const auto uid =
        CFStringCreateWithCString(kCFAllocatorDefault, id->coreaudio, kCFStringEncodingUTF8);
    if (!uid)
        return device;
    property(kAudioObjectSystemObject, kAudioHardwarePropertyTranslateUIDToDevice, device,
             sizeof(uid), static_cast<const void*>(&uid));
    CFRelease(uid);
    return device;
}
} // namespace
bool managedOutput(const ma_context& context) { return context.backend == ma_backend_coreaudio; }
// Core Audio outputs open at the device's rate, and the default one always follows the system.
void useSystemFormat(ma_device_config& /*config*/, bool /*followDefault*/) {}
std::string outputEndpoint(const ma_device& device) { return device.playback.pID->coreaudio; }
bool outputFormatChanged(ma_context& /*context*/, const ma_device_id* id, ma_uint32 rate,
                         ma_uint32 /*channels*/) {
    Float64 nominal = 0;
    const auto device = outputDevice(id);
    return device == kAudioObjectUnknown ||
           !property(device, kAudioDevicePropertyNominalSampleRate, nominal) ||
           static_cast<ma_uint32>(nominal) != rate;
}
} // namespace cerise
