#pragma once
#include <atomic>
#include <mutex>
#include <stop_token>
#include <string>
#include <thread>
#include <vector>

namespace cerise {
/// Decodes a natively rendered (Atmos) track beside its playback, so the reactive background
/// can analyse audio that never passes through the PCM output.
class SpatialPulse {
  public:
    SpatialPulse(std::string input, int sampleRate, double position);
    const std::string& input() const { return input_; }
    /// Lets decoding reach the playback position and moves out the mono samples decoded so far.
    void follow(double position, std::vector<float>& mono);

  private:
    std::string input_;
    int sampleRate_;
    std::atomic<double> target_;
    std::mutex mutex_;
    std::vector<float> mono_;
    // Last, so it stops before the members it uses are destroyed.
    std::jthread thread_;
    void run(std::stop_token stop, double position);
};
} // namespace cerise
