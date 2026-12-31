#pragma once
#include <miniaudio.h>
#include <string>

namespace cerise {
/// Whether the platform layer can inspect this backend's outputs and open them itself.
bool managedOutput(const ma_context& context);
/// Opens the output at the system's mix rate without resampling. A followed default output moves
/// along when the user picks another one.
void useSystemFormat(ma_device_config& config, bool followDefault);
/// The system's id of an explicitly chosen output. Only for a managed output.
std::string outputEndpoint(const ma_device& device);
/// Whether an output's mix format no longer matches, or can no longer be read. miniaudio does not
/// report these changes. A null id is the default output.
bool outputFormatChanged(ma_context& context, const ma_device_id* id, ma_uint32 rate,
                         ma_uint32 channels);
} // namespace cerise
