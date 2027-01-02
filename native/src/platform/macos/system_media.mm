#include "platform/system_media.hpp"
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <exception>

#import <AppKit/AppKit.h>
#import <MediaPlayer/MediaPlayer.h>

namespace cerise {
namespace {
// The media center is used from the main thread, whose event loop also delivers the commands.
void onMain(dispatch_block_t block) { dispatch_async(dispatch_get_main_queue(), block); }
NSString* text(const Json& item, const char* key) {
    return @(item.value(key, std::string{}).c_str()) ?: @"";
}
} // namespace
struct SystemMedia::Impl {
    Emit emit;
    NSMutableArray<MPRemoteCommand*>* commands = [NSMutableArray array];
    NSMutableArray* targets = [NSMutableArray array];
    // Only used on the main thread.
    NSMutableDictionary<NSString*, id>* info = [NSMutableDictionary dictionary];
    std::chrono::steady_clock::time_point last{};
    std::string state;

    void handle(MPRemoteCommand* command,
                MPRemoteCommandHandlerStatus (^handler)(MPRemoteCommandEvent*)) {
        [commands addObject:command];
        [targets addObject:[command addTargetWithHandler:handler]];
    }
    void send(MPRemoteCommand* command, const char* event) {
        handle(command, ^(MPRemoteCommandEvent*) {
          return report(emit, event, nullptr);
        });
    }
    static MPRemoteCommandHandlerStatus report(const Emit& emit, const char* event,
                                               const Json& payload) noexcept {
        try {
            emit(event, payload);
            return MPRemoteCommandHandlerStatusSuccess;
        } catch (const std::exception& error) {
            std::fputs(error.what(), stderr);
            return MPRemoteCommandHandlerStatusCommandFailed;
        }
    }
    explicit Impl(Emit callback) : emit(std::move(callback)) {
        dispatch_sync(dispatch_get_main_queue(), ^{
          MPRemoteCommandCenter* const center = MPRemoteCommandCenter.sharedCommandCenter;
          send(center.playCommand, "smtc:play");
          send(center.pauseCommand, "smtc:pause");
          send(center.nextTrackCommand, "smtc:next");
          send(center.previousTrackCommand, "smtc:previous");
          // Headphone buttons and the play key send this one.
          handle(center.togglePlayPauseCommand, ^(MPRemoteCommandEvent*) {
            const bool playing = MPNowPlayingInfoCenter.defaultCenter.playbackState ==
                                 MPNowPlayingPlaybackStatePlaying;
            return report(emit, playing ? "smtc:pause" : "smtc:play", nullptr);
          });
          handle(center.changePlaybackPositionCommand, ^(MPRemoteCommandEvent* event) {
            auto* const change = static_cast<MPChangePlaybackPositionCommandEvent*>(event);
            return report(emit, "smtc:seek", change.positionTime);
          });
        });
    }
    ~Impl() {
        // Waits, so that no command reaches `emit` afterwards.
        dispatch_sync(dispatch_get_main_queue(), ^{
          for (NSUInteger i = 0; i < commands.count; ++i)
              [commands[i] removeTarget:targets[i]];
          MPNowPlayingInfoCenter.defaultCenter.nowPlayingInfo = nil;
          MPNowPlayingInfoCenter.defaultCenter.playbackState = MPNowPlayingPlaybackStateStopped;
        });
    }
    Impl(const Impl&) = delete;
    Impl& operator=(const Impl&) = delete;
};
SystemMedia::SystemMedia(Emit emit) : impl_(std::make_unique<Impl>(std::move(emit))) {}
SystemMedia::~SystemMedia() = default;
void SystemMedia::metadata(const Json& item) {
    @autoreleasepool {
        NSMutableDictionary<NSString*, id>* const values = [@{
            MPMediaItemPropertyTitle : text(item, "title"),
            MPMediaItemPropertyArtist : text(item, "artist"),
            MPMediaItemPropertyAlbumTitle : text(item, "album"),
        } mutableCopy];
        if (item.value("cover_path", Json{}).is_string()) {
            NSImage* const cover = [[NSImage alloc]
                initWithContentsOfFile:@(item["cover_path"].get<std::string>().c_str())];
            if (cover && cover.size.width > 0)
                values[MPMediaItemPropertyArtwork] =
                    [[MPMediaItemArtwork alloc] initWithBoundsSize:cover.size
                                                    requestHandler:^(CGSize) {
                                                      return cover;
                                                    }];
        }
        NSMutableDictionary<NSString*, id>* const info = impl_->info;
        onMain(^{
          [info setDictionary:values];
          MPNowPlayingInfoCenter.defaultCenter.nowPlayingInfo = info;
        });
    }
}
void SystemMedia::update(const Json& snapshot) {
    const auto state = snapshot.at("status").get<std::string>();
    const auto now = std::chrono::steady_clock::now();
    if (state == impl_->state && now - impl_->last < std::chrono::milliseconds(500))
        return;
    impl_->last = now;
    impl_->state = state;
    const bool loaded = !snapshot.at("path").is_null();
    const auto playback = state == "playing" ? MPNowPlayingPlaybackStatePlaying
                          : loaded           ? MPNowPlayingPlaybackStatePaused
                                             : MPNowPlayingPlaybackStateStopped;
    const auto duration =
        snapshot.at("duration").is_number() ? snapshot.at("duration").get<double>() : 0;
    const auto position =
        duration > 0 ? std::clamp(snapshot.at("position").get<double>(), 0.0, duration) : 0;
    @autoreleasepool {
        NSMutableDictionary<NSString*, id>* const info = impl_->info;
        onMain(^{
          MPNowPlayingInfoCenter* const center = MPNowPlayingInfoCenter.defaultCenter;
          if (duration > 0) {
              info[MPMediaItemPropertyPlaybackDuration] = @(duration);
              info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = @(position);
          }
          info[MPNowPlayingInfoPropertyPlaybackRate] =
              @(playback == MPNowPlayingPlaybackStatePlaying ? 1.0 : 0.0);
          center.nowPlayingInfo = loaded ? info : nil;
          center.playbackState = playback;
        });
    }
}
} // namespace cerise
