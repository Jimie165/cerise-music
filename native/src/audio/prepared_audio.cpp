#include "audio/prepared_audio.hpp"
#include <iostream>

namespace cerise {
PreparedAudio::PreparedAudio()
    : worker_([this](std::stop_token stop) {
          while (!stop.stop_requested()) {
              std::unique_lock lock(mutex_);
              changed_.wait(lock, stop, [this] { return pending_; });
              if (stop.stop_requested())
                  return;
              const auto target = target_;
              const auto rate = rate_;
              const auto channels = channels_;
              const auto revision = revision_;
              const auto cancellation = cancellation_.get_token();
              pending_ = false;
              lock.unlock();
              std::unique_ptr<Ready> ready;
              try {
                  ready = std::make_unique<Ready>();
                  ready->decoder =
                      std::make_unique<AudioDecoder>(target, rate, cancellation, channels);
                  const auto samples = static_cast<std::size_t>(
                      static_cast<unsigned>(rate) * ready->decoder->outputChannels() / 2);
                  // Windows opens JOC directly. A PCM fallback can decode from the untouched head.
                  while (!ready->decoder->isDolbyJoc() && ready->pcm.size() < samples &&
                         !cancellation.stop_requested()) {
                      const auto pcm = ready->decoder->read();
                      if (pcm.empty())
                          break;
                      ready->pcm.append_range(pcm);
                  }
              } catch (const std::exception& error) {
                  ready.reset();
                  if (!cancellation.stop_requested())
                      std::cerr << "[audio-prepare] " << error.what() << '\n';
              }
              lock.lock();
              if (revision != revision_ || cancellation.stop_requested())
                  continue;
              if (ready && (ready->decoder->isDolbyJoc() || !ready->pcm.empty()))
                  ready_ = std::move(ready);
              else
                  // A later request for this same URL may retry after a transient failure.
                  target_.clear();
          }
      }) {}
PreparedAudio::~PreparedAudio() {
    worker_.request_stop();
    cancel();
    changed_.notify_all();
}
bool PreparedAudio::prepare(const std::string& path, int outputRate, bool allowDolbyJoc,
                            unsigned deviceChannels) {
    const std::lock_guard lock(mutex_);
    if (target_ == path && rate_ == outputRate && channels_ == deviceChannels)
        return ready_ && (allowDolbyJoc || !ready_->decoder->isDolbyJoc());
    cancellation_.request_stop();
    cancellation_ = std::stop_source{};
    target_ = path;
    rate_ = outputRate;
    channels_ = deviceChannels;
    ++revision_;
    ready_.reset();
    pending_ = true;
    changed_.notify_all();
    return false;
}
void PreparedAudio::cancel() {
    const std::lock_guard lock(mutex_);
    cancellation_.request_stop();
    ++revision_;
    target_.clear();
    pending_ = false;
    ready_.reset();
}
std::unique_ptr<PreparedAudio::Ready> PreparedAudio::take(const std::string& path,
                                                          bool allowDolbyJoc) {
    const std::lock_guard lock(mutex_);
    if (target_ != path || !ready_ || (!allowDolbyJoc && ready_->decoder->isDolbyJoc()))
        return nullptr;
    ready_->decoder->finishPreparation();
    target_.clear();
    return std::move(ready_);
}
} // namespace cerise
