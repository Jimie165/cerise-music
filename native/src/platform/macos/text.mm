#include "platform/text.hpp"
#include <cstdint>
#include <utility>

#import <Foundation/Foundation.h>

namespace cerise {
namespace {
std::u16string characters(NSString* text) {
    std::u16string result(text.length, u'\0');
    static_assert(sizeof(unichar) == sizeof(char16_t));
    [text getBytes:result.data()
             maxLength:result.size() * sizeof(char16_t)
            usedLength:nullptr
              encoding:NSUTF16LittleEndianStringEncoding
               options:0
                 range:NSMakeRange(0, text.length)
        remainingRange:nullptr];
    return result;
}
NSString* string(std::u16string_view text) {
    return [[NSString alloc] initWithBytes:text.data()
                                    length:text.size() * sizeof(char16_t)
                                  encoding:NSUTF16LittleEndianStringEncoding];
}
// Tags without a declared encoding mostly come from Windows taggers, which write the code page of
// the user's language. macOS has no such setting, so the preferred language stands in for it.
CFStringEncoding legacyEncoding() {
    NSString* const language = NSLocale.preferredLanguages.firstObject ?: @"";
    if ([language hasPrefix:@"zh-Hant"] || [language hasPrefix:@"zh-TW"] ||
        [language hasPrefix:@"zh-HK"])
        return kCFStringEncodingDOSChineseTrad;
    for (const auto& [prefix, encoding] :
         {std::pair{@"zh", CFStringEncoding{kCFStringEncodingGB_18030_2000}},
          std::pair{@"ja", CFStringEncoding{kCFStringEncodingDOSJapanese}},
          std::pair{@"ko", CFStringEncoding{kCFStringEncodingDOSKorean}},
          std::pair{@"ru", CFStringEncoding{kCFStringEncodingWindowsCyrillic}}})
        if ([language hasPrefix:prefix])
            return encoding;
    return kCFStringEncodingWindowsLatin1;
}
} // namespace
std::u16string toUtf16(std::string_view text) {
    std::u16string result;
    result.reserve(text.size());
    for (std::size_t i = 0; i < text.size();) {
        const auto lead = static_cast<unsigned char>(text[i++]);
        if (lead < 0x80) {
            result += static_cast<char16_t>(lead);
            continue;
        }
        const int length = lead >= 0xc2 && lead <= 0xdf   ? 1
                           : lead >= 0xe0 && lead <= 0xef ? 2
                           : lead >= 0xf0 && lead <= 0xf4 ? 3
                                                          : 0;
        // The first continuation byte excludes overlong forms, surrogates and values past U+10FFFF.
        unsigned char low = lead == 0xe0 ? 0xa0 : lead == 0xf0 ? 0x90 : 0x80;
        unsigned char high = lead == 0xed ? 0x9f : lead == 0xf4 ? 0x8f : 0xbf;
        std::uint32_t code = lead & (0x3fU >> length);
        int read = 0;
        for (; read < length && i < text.size(); ++read, ++i) {
            const auto next = static_cast<unsigned char>(text[i]);
            if (next < low || next > high)
                break;
            code = code << 6 | (next & 0x3fU);
            low = 0x80;
            high = 0xbf;
        }
        if (length == 0 || read < length)
            result += u'\ufffd';
        else if (code < 0x10000)
            result += static_cast<char16_t>(code);
        else {
            result += static_cast<char16_t>(0xd800 + ((code - 0x10000) >> 10));
            result += static_cast<char16_t>(0xdc00 + ((code - 0x10000) & 0x3ff));
        }
    }
    return result;
}
std::optional<std::string> toUtf8(std::u16string_view text) {
    std::string result;
    result.reserve(text.size() * 3);
    const auto append = [&result](std::uint32_t byte) { result += static_cast<char>(byte); };
    for (std::size_t i = 0; i < text.size(); ++i) {
        std::uint32_t code = text[i];
        if (code >= 0xd800 && code <= 0xdfff) {
            if (code >= 0xdc00 || i + 1 == text.size() || text[i + 1] < 0xdc00 ||
                text[i + 1] > 0xdfff)
                return std::nullopt;
            code = 0x10000 + ((code - 0xd800) << 10) + (text[++i] - 0xdc00U);
        }
        if (code < 0x80)
            append(code);
        else {
            if (code < 0x800)
                append(0xc0 | code >> 6);
            else {
                if (code < 0x10000)
                    append(0xe0 | code >> 12);
                else {
                    append(0xf0 | code >> 18);
                    append(0x80 | (code >> 12 & 0x3f));
                }
                append(0x80 | (code >> 6 & 0x3f));
            }
            append(0x80 | (code & 0x3f));
        }
    }
    return result;
}
std::u16string lowercase(std::u16string_view text) {
    @autoreleasepool {
        return characters(string(text).lowercaseString);
    }
}
std::string decodeLegacy(std::string_view text) {
    @autoreleasepool {
        NSData* const data = [NSData dataWithBytes:text.data() length:text.size()];
        if ([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding])
            return std::string(text);
        NSString* decoded = [[NSString alloc]
            initWithData:data
                encoding:CFStringConvertEncodingToNSStringEncoding(legacyEncoding())];
        // Every byte is a Latin-1 character, so the second attempt cannot fail.
        if (!decoded)
            decoded = [[NSString alloc] initWithData:data encoding:NSISOLatin1StringEncoding];
        return decoded.UTF8String;
    }
}
} // namespace cerise
