#pragma once
#include "audio/audio_decoder.hpp"
#include <condition_variable>
#include <cstdint>
#include <mutex>
#include <thread>
#include <vector>

namespace cerise {
// One upcoming decoder. Preparation never blocks the audio command thread.
class PreparedAudio {
  public:
    struct Ready {
        std::unique_ptr<AudioDecoder> decoder;
        std::vector<float> pcm;
    };
    PreparedAudio();
    ~PreparedAudio();
    bool prepare(const std::string& path, int outputRate, bool allowDolbyJoc = true,
                 unsigned deviceChannels = 2);
    void cancel();
    std::unique_ptr<Ready> take(const std::string& path, bool allowDolbyJoc = true);

  private:
    std::mutex mutex_;
    std::condition_variable_any changed_;
    std::string target_;
    int rate_ = 0;
    unsigned channels_ = 2;
    std::uint64_t revision_ = 0;
    bool pending_ = false;
    std::stop_source cancellation_;
    std::unique_ptr<Ready> ready_;
    std::jthread worker_;
};
} // namespace cerise
