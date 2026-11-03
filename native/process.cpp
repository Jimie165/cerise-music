#include "process.hpp"
#include <array>
#include <condition_variable>
#include <mutex>
#include <system_error>

namespace cerise {
namespace {
void checked(BOOL result) {
    if (!result)
        throw std::system_error(static_cast<int>(GetLastError()), std::system_category());
}
std::wstring quote(const std::wstring& input) {
    std::wstring result = L"\"";
    std::size_t slashes = 0;
    for (const wchar_t character : input) {
        if (character == L'\\') {
            ++slashes;
            continue;
        }
        if (character == L'\"')
            result.append(slashes * 2 + 1, L'\\');
        else
            result.append(slashes, L'\\');
        slashes = 0;
        result += character;
    }
    result.append(slashes * 2, L'\\');
    return result + L'\"';
}
struct Attributes {
    std::vector<std::byte> storage;
    LPPROC_THREAD_ATTRIBUTE_LIST list{};
    explicit Attributes(std::array<HANDLE, 3>& handles) {
        SIZE_T bytes = 0;
        InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes);
        storage.resize(bytes);
        // Windows requires caller-owned, suitably aligned storage for this opaque ABI structure.
        list = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(static_cast<void*>(storage.data()));
        checked(InitializeProcThreadAttributeList(list, 1, 0, &bytes));
        if (!UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles.data(),
                                       sizeof(handles), nullptr, nullptr)) {
            DeleteProcThreadAttributeList(list);
            list = nullptr;
            checked(FALSE);
        }
    }
    ~Attributes() {
        if (list)
            DeleteProcThreadAttributeList(list);
    }
};
} // namespace
Child::Child(const fs::path& executable, const std::vector<std::string>& args) {
    SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    HANDLE readOutput{}, writeOutput{}, readError{}, writeError{};
    checked(CreatePipe(&readOutput, &writeOutput, &security, 0));
    output_.reset(readOutput);
    Handle outputWrite(writeOutput);
    checked(CreatePipe(&readError, &writeError, &security, 0));
    error_.reset(readError);
    Handle errorWrite(writeError);
    checked(SetHandleInformation(output_.get(), HANDLE_FLAG_INHERIT, 0));
    checked(SetHandleInformation(error_.get(), HANDLE_FLAG_INHERIT, 0));
    const Handle input(CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                   &security, OPEN_EXISTING, 0, nullptr));
    if (input.get() == INVALID_HANDLE_VALUE)
        checked(FALSE);
    std::array<HANDLE, 3> handles{input.get(), outputWrite.get(), errorWrite.get()};
    const Attributes attributes(handles);
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input.get();
    startup.StartupInfo.hStdOutput = outputWrite.get();
    startup.StartupInfo.hStdError = errorWrite.get();
    startup.lpAttributeList = attributes.list;
    auto command = quote(executable.wstring());
    for (const auto& arg : args)
        command += L" " + quote(path(arg).wstring());
    PROCESS_INFORMATION information{};
    checked(CreateProcessW(executable.c_str(), command.data(), nullptr, nullptr, TRUE,
                           CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT,
                           nullptr, executable.parent_path().c_str(), &startup.StartupInfo,
                           &information));
    process_.reset(information.hProcess);
    const Handle thread(information.hThread);
    job_.reset(CreateJobObjectW(nullptr, nullptr));
    if (!job_) {
        cancel();
        checked(FALSE);
    }
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job_.get(), JobObjectExtendedLimitInformation, &limits,
                                 sizeof(limits)) ||
        !AssignProcessToJobObject(job_.get(), process_.get())) {
        cancel();
        checked(FALSE);
    }
    if (ResumeThread(thread.get()) == static_cast<DWORD>(-1)) {
        cancel();
        checked(FALSE);
    }
    outputWrite.reset();
    errorWrite.reset();
    errorReader_ = std::jthread([this] {
        std::array<char, 2048> buffer{};
        DWORD count = 0;
        while (ReadFile(error_.get(), buffer.data(), static_cast<DWORD>(buffer.size()), &count,
                        nullptr) &&
               count > 0) {
            if (errors_.size() < 16384)
                errors_.append(buffer.data(), std::min<std::size_t>(count, 16384 - errors_.size()));
        }
    });
}
Child::~Child() {
    cancel();
    if (errorReader_.joinable())
        errorReader_.join();
}
void Child::cancel() noexcept {
    if (process_ && WaitForSingleObject(process_.get(), 0) == WAIT_TIMEOUT)
        TerminateProcess(process_.get(), 1);
}
std::size_t Child::read(void* buffer, std::size_t size) {
    DWORD count = 0;
    if (!ReadFile(output_.get(), buffer, static_cast<DWORD>(size), &count, nullptr)) {
        if (GetLastError() != ERROR_BROKEN_PIPE)
            checked(FALSE);
        return 0;
    }
    return count;
}
unsigned long Child::finish() {
    if (WaitForSingleObject(process_.get(), 30000) == WAIT_TIMEOUT) {
        cancel();
        throw Error("DECODE", "Media tool timed out");
    }
    if (errorReader_.joinable())
        errorReader_.join();
    DWORD exit = 0;
    checked(GetExitCodeProcess(process_.get(), &exit));
    return exit;
}
std::string capture(const fs::path& executable, const std::vector<std::string>& args,
                    std::size_t limit) {
    Child child(executable, args);
    std::mutex deadlineMutex;
    std::condition_variable_any deadline;
    std::atomic_bool timedOut{false};
    std::jthread watchdog([&](std::stop_token stop) {
        std::unique_lock lock(deadlineMutex);
        deadline.wait_for(lock, stop, std::chrono::seconds(30), [] { return false; });
        if (!stop.stop_requested()) {
            timedOut.store(true);
            child.cancel();
        }
    });
    std::string result;
    std::array<char, 16384> buffer{};
    for (;;) {
        const auto count = child.read(buffer.data(), buffer.size());
        if (count == 0)
            break;
        if (result.size() + count > limit)
            throw Error("DECODE", "Media tool output exceeds limit");
        result.append(buffer.data(), count);
    }
    const auto exit = child.finish();
    watchdog.request_stop();
    watchdog.join();
    if (timedOut.load())
        throw Error("DECODE", "Media tool timed out");
    if (exit != 0)
        throw Error("DECODE", child.errors().empty() ? "Media tool failed" : child.errors());
    return result;
}
} // namespace cerise
