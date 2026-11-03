#pragma once
#include "common.hpp"
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <memory>
#include <mutex>
#include <thread>
#include <vector>
#include <windows.h>

namespace cerise {
struct HandleCloser {
    void operator()(void* handle) const noexcept {
        if (handle && handle != INVALID_HANDLE_VALUE)
            CloseHandle(handle);
    }
};
using Handle = std::unique_ptr<void, HandleCloser>;
class Child {
    Handle process_;
    Handle output_;
    Handle error_;
    Handle job_;
    std::jthread errorReader_;
    std::string errors_;

  public:
    Child(const fs::path& executable, const std::vector<std::string>& args);
    Child(const Child&) = delete;
    Child& operator=(const Child&) = delete;
    ~Child();
    std::size_t read(void* buffer, std::size_t size);
    void cancel() noexcept;
    unsigned long finish();
    const std::string& errors() const { return errors_; } // Only after finish()/errorReader join.
};
std::string capture(const fs::path& executable, const std::vector<std::string>& args,
                    std::size_t limit = 8 * 1024 * 1024);
} // namespace cerise
