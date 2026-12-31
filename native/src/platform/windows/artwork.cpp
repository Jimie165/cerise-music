#include "platform/artwork.hpp"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <format>
#include <fstream>
#include <shlwapi.h>
#include <system_error>
#include <wincodec.h>
#include <wrl/client.h>

namespace cerise {
namespace {
using Microsoft::WRL::ComPtr;
void checked(HRESULT result) {
    if (FAILED(result))
        throw Error("DECODE", std::format("Image processing failed (0x{:08X}): {}",
                                          static_cast<unsigned long>(result),
                                          std::system_category().message(result)));
}
class Apartment {
    bool owned_ = false;

  public:
    Apartment() {
        const auto result = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        // A thread already in another apartment can still use the free-threaded WIC factory.
        if (result != RPC_E_CHANGED_MODE)
            checked(result);
        owned_ = SUCCEEDED(result);
    }
    ~Apartment() {
        if (owned_)
            CoUninitialize();
    }
    Apartment(const Apartment&) = delete;
    Apartment& operator=(const Apartment&) = delete;
};
void encodeJpeg(IWICImagingFactory& factory, IWICBitmapSource& source, const fs::path& file) {
    ComPtr<IWICFormatConverter> converter;
    checked(factory.CreateFormatConverter(&converter));
    checked(converter->Initialize(&source, GUID_WICPixelFormat24bppBGR, WICBitmapDitherTypeNone,
                                  nullptr, 0, WICBitmapPaletteTypeCustom));
    UINT width = 0, height = 0;
    checked(converter->GetSize(&width, &height));
    ComPtr<IWICStream> output;
    checked(factory.CreateStream(&output));
    checked(output->InitializeFromFilename(file.c_str(), GENERIC_WRITE));
    ComPtr<IWICBitmapEncoder> encoder;
    checked(factory.CreateEncoder(GUID_ContainerFormatJpeg, nullptr, &encoder));
    checked(encoder->Initialize(output.Get(), WICBitmapEncoderNoCache));
    ComPtr<IWICBitmapFrameEncode> frame;
    ComPtr<IPropertyBag2> options;
    checked(encoder->CreateNewFrame(&frame, &options));
    wchar_t qualityName[] = L"ImageQuality";
    PROPBAG2 quality{};
    quality.pstrName = qualityName;
    VARIANT value{};
    value.vt = VT_R4;
    value.fltVal = 0.9F;
    checked(options->Write(1, &quality, &value));
    checked(frame->Initialize(options.Get()));
    checked(frame->SetSize(width, height));
    WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
    checked(frame->SetPixelFormat(&format));
    checked(frame->WriteSource(converter.Get(), nullptr));
    checked(frame->Commit());
    checked(encoder->Commit());
}
} // namespace
fs::path writeArtwork(std::span<const std::uint8_t> image, std::optional<unsigned> limit,
                      fs::path target) {
    static std::atomic_uint64_t sequence{0};
    const auto temporary = target.parent_path() /
                           (utf8(target.stem()) + "-tmp-" + std::to_string(GetCurrentProcessId()) +
                            "-" + std::to_string(++sequence) + ".jpg");
    struct Cleanup {
        fs::path file;
        ~Cleanup() {
            std::error_code error;
            fs::remove(file, error);
        }
    };
    const Cleanup cleanup{temporary};
    {
        const Apartment apartment;
        ComPtr<IWICImagingFactory> factory;
        checked(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                 IID_PPV_ARGS(&factory)));
        ComPtr<IStream> input;
        input.Attach(SHCreateMemStream(image.data(), static_cast<UINT>(image.size())));
        if (!input)
            throw std::bad_alloc();
        ComPtr<IWICBitmapDecoder> decoder;
        const auto opened = factory->CreateDecoderFromStream(
            input.Get(), nullptr, WICDecodeMetadataCacheOnDemand, &decoder);
        if (opened == WINCODEC_ERR_COMPONENTNOTFOUND)
            throw Error("INVALID_INPUT", "Unsupported image format");
        checked(opened);
        GUID container{};
        checked(decoder->GetContainerFormat(&container));
        ComPtr<IWICBitmapFrameDecode> frame;
        checked(decoder->GetFrame(0, &frame));
        UINT width = 0, height = 0;
        checked(frame->GetSize(&width, &height));
        const bool fits = !limit || (width <= *limit && height <= *limit);
        if (!limit) {
            if (container == GUID_ContainerFormatPng)
                target.replace_extension(".png");
            else if (container == GUID_ContainerFormatGif)
                target.replace_extension(".gif");
            else if (container == GUID_ContainerFormatWebp)
                target.replace_extension(".webp");
            else if (container == GUID_ContainerFormatBmp)
                target.replace_extension(".bmp");
        }
        if ((fits && container == GUID_ContainerFormatJpeg) ||
            (!limit && target.extension() != ".jpg")) {
            std::ofstream output(temporary, std::ios::binary);
            output.write(static_cast<const char*>(static_cast<const void*>(image.data())),
                         static_cast<std::streamsize>(image.size()));
            if (!output.flush())
                throw Error("IO", "Cannot write cached artwork");
        } else if (fits) {
            encodeJpeg(*factory.Get(), *frame.Get(), temporary);
        } else {
            const auto scale =
                std::min(static_cast<double>(*limit) / width, static_cast<double>(*limit) / height);
            const auto scaled = [&](UINT size) {
                return std::max(1U, static_cast<UINT>(std::lround(size * scale)));
            };
            ComPtr<IWICBitmapScaler> scaler;
            checked(factory->CreateBitmapScaler(&scaler));
            checked(scaler->Initialize(frame.Get(), scaled(width), scaled(height),
                                       WICBitmapInterpolationModeHighQualityCubic));
            encodeJpeg(*factory.Get(), *scaler.Get(), temporary);
        }
    }
    if (!MoveFileExW(temporary.c_str(), target.c_str(), MOVEFILE_REPLACE_EXISTING))
        throw Error("IO", "Cannot publish cached artwork");
    return target;
}
} // namespace cerise
