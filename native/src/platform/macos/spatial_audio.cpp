#include "platform/headphone_output.hpp"
#include "platform/spatial_playback.hpp"

// Neither spatial path exists on macOS: surround and Atmos play through the player's PCM path.
namespace cerise {
std::unique_ptr<HeadphoneOutput> HeadphoneOutput::open(std::string /*endpoint*/,
                                                       unsigned /*mixRate*/, Render /*render*/) {
    return nullptr;
}
struct SpatialPlayback::State {};
SpatialPlayback::SpatialPlayback() = default;
SpatialPlayback::~SpatialPlayback() = default;
void SpatialPlayback::cleanupTemporaryFiles() {}
SpatialPlayback::Mode SpatialPlayback::mode(const std::string& /*endpoint*/) {
    return Mode::unavailable;
}
std::unique_ptr<SpatialPlayback> SpatialPlayback::open(const std::string& /*input*/,
                                                       const std::string& /*device*/,
                                                       double /*position*/, float /*volume*/,
                                                       bool /*waitForReady*/) {
    return nullptr;
}
// Never reached, since nothing can be opened.
void SpatialPlayback::play() {}
void SpatialPlayback::pause() {}
void SpatialPlayback::seek(double /*seconds*/) {}
void SpatialPlayback::volume(float /*value*/) {}
void SpatialPlayback::rampVolume(float /*value*/) {}
SpatialPlayback::Status SpatialPlayback::openingStatus() { return Status::failed; }
SpatialPlayback::Status SpatialPlayback::update() { return Status::failed; }
double SpatialPlayback::position() const { return 0; }
double SpatialPlayback::duration() const { return 0; }
std::int64_t SpatialPlayback::listenedMs() const { return 0; }
SpatialPlayback::Mode SpatialPlayback::openedMode() const { return Mode::unavailable; }
bool SpatialPlayback::atmosActive() const { return false; }
} // namespace cerise
