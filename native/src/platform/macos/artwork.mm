#include "platform/artwork.hpp"
#include "platform/system.hpp"
#include <atomic>
#include <fstream>
#include <memory>
#include <system_error>
#include <type_traits>

#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

namespace cerise {
namespace {
struct Release {
    void operator()(const void* object) const noexcept { CFRelease(object); }
};
template <typename T> using Ref = std::unique_ptr<std::remove_pointer_t<T>, Release>;

void encodeJpeg(CGImageRef image, const fs::path& file) {
    const Ref<CGImageDestinationRef> output(
        CGImageDestinationCreateWithURL((__bridge CFURLRef)[NSURL fileURLWithPath:@(file.c_str())],
                                        (__bridge CFStringRef)UTTypeJPEG.identifier, 1, nullptr));
    if (!output)
        throw Error("IO", "Cannot write cached artwork");
    NSDictionary* const options = @{
        (__bridge NSString*)kCGImageDestinationLossyCompressionQuality : @0.9,
    };
    CGImageDestinationAddImage(output.get(), image, (__bridge CFDictionaryRef)options);
    if (!CGImageDestinationFinalize(output.get()))
        throw Error("DECODE", "Image processing failed");
}
} // namespace
fs::path writeArtwork(std::span<const std::uint8_t> image, std::optional<unsigned> limit,
                      fs::path target) {
    static std::atomic_uint64_t sequence{0};
    const auto temporary =
        target.parent_path() / (utf8(target.stem()) + "-tmp-" + std::to_string(processId()) + "-" +
                                std::to_string(++sequence) + ".jpg");
    struct Cleanup {
        fs::path file;
        ~Cleanup() {
            std::error_code error;
            fs::remove(file, error);
        }
    };
    const Cleanup cleanup{temporary};
    @autoreleasepool {
        NSData* const data = [NSData dataWithBytes:image.data() length:image.size()];
        const Ref<CGImageSourceRef> source(
            CGImageSourceCreateWithData((__bridge CFDataRef)data, nullptr));
        NSString* const type =
            source ? (__bridge NSString*)CGImageSourceGetType(source.get()) : nil;
        if (!type)
            throw Error("INVALID_INPUT", "Unsupported image format");
        const Ref<CGImageRef> frame(CGImageSourceCreateImageAtIndex(source.get(), 0, nullptr));
        if (!frame)
            throw Error("DECODE", "Image processing failed");
        const bool jpeg = [type isEqualToString:UTTypeJPEG.identifier];
        const bool fits = !limit || (CGImageGetWidth(frame.get()) <= *limit &&
                                     CGImageGetHeight(frame.get()) <= *limit);
        if (!limit) {
            if ([type isEqualToString:UTTypePNG.identifier])
                target.replace_extension(".png");
            else if ([type isEqualToString:UTTypeGIF.identifier])
                target.replace_extension(".gif");
            else if ([type isEqualToString:UTTypeWebP.identifier])
                target.replace_extension(".webp");
            else if ([type isEqualToString:UTTypeBMP.identifier])
                target.replace_extension(".bmp");
        }
        if ((fits && jpeg) || (!limit && target.extension() != ".jpg")) {
            std::ofstream output(temporary, std::ios::binary);
            output.write(static_cast<const char*>(static_cast<const void*>(image.data())),
                         static_cast<std::streamsize>(image.size()));
            if (!output.flush())
                throw Error("IO", "Cannot write cached artwork");
        } else if (fits) {
            encodeJpeg(frame.get(), temporary);
        } else {
            NSDictionary* const options = @{
                (__bridge NSString*)kCGImageSourceCreateThumbnailFromImageAlways : @YES,
                (__bridge NSString*)kCGImageSourceThumbnailMaxPixelSize : @(*limit),
            };
            const Ref<CGImageRef> scaled(CGImageSourceCreateThumbnailAtIndex(
                source.get(), 0, (__bridge CFDictionaryRef)options));
            if (!scaled)
                throw Error("DECODE", "Image processing failed");
            encodeJpeg(scaled.get(), temporary);
        }
    }
    std::error_code error;
    fs::rename(temporary, target, error);
    if (error)
        throw Error("IO", "Cannot publish cached artwork");
    return target;
}
} // namespace cerise
