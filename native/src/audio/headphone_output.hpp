#pragma once
#include <atomic>
#include <functional>
#include <memory>
#include <string>
#include <thread>

namespace cerise {
// The Windows spatial renderer consumes one mono buffer per speaker at 48 kHz.
class HeadphoneOutput {
    std::atomic_bool failed_{false};
    std::jthread thread_;

  public:
    using Render = std::function<void(float*, unsigned)>;
    static std::unique_ptr<HeadphoneOutput> open(std::wstring endpoint, unsigned mixRate,
                                                 Render render);
    bool failed() const { return failed_.load(); }
};
} // namespace cerise
