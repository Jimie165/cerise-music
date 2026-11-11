#pragma once
#include "audio_decoder.hpp"
#include <chrono>
#include <thread>

namespace cerise {
inline constexpr auto audioRampFrames = AudioDecoder::rate * 10 / 1000;
inline constexpr float audioRampStep = 1.0F / audioRampFrames;
inline constexpr auto audioProgressTimeout = std::chrono::milliseconds(100);

// Best-effort envelope/delay draining on the command thread. Device state can
// remain "started" after callbacks stop, so it cannot be the only termination condition.
template <class Pending> void waitForAudioProgress(Pending pending) {
    const auto deadline = std::chrono::steady_clock::now() + audioProgressTimeout;
    while (pending() && std::chrono::steady_clock::now() < deadline)
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
}
} // namespace cerise
