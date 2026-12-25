#pragma once

// Pictures made in memory, and what comes back of them from the converter and
// from recorded files.

#include <cmath>
#include <cstdint>
#include <filesystem>
#include <string>
#include <vector>

#include "capture/d3d_context.h"
#include "capture/frame_source.h"
#include "test_harness.h"

namespace test {

using namespace usee::recorder_host;

struct Rgb {
  double r = 0;
  double g = 0;
  double b = 0;
};

// A picture in memory, a pixel at a time.
class Bitmap {
 public:
  Bitmap(unsigned width, unsigned height, Rgb colour = {})
      : width(width), height(height), pixels(std::size_t{width} * height, colour) {}

  Rgb& at(unsigned x, unsigned y) { return pixels[std::size_t{y} * width + x]; }
  // The pixel there, or the closest one for a place outside.
  const Rgb& nearest(std::int64_t x, std::int64_t y) const {
    const auto column = std::clamp<std::int64_t>(x, 0, width - 1);
    const auto row = std::clamp<std::int64_t>(y, 0, height - 1);
    return pixels[static_cast<std::size_t>(row * width + column)];
  }

  unsigned width;
  unsigned height;
  std::vector<Rgb> pixels;
};

// In a texture that can only be read, as those of Windows' captures are: it
// takes no notice of what is copied into it.
inline CapturedPicture picture_of(const D3DContext& d3d, const Bitmap& bitmap) {
  std::vector<std::uint32_t> bgra(bitmap.pixels.size());
  for (std::size_t index = 0; index < bgra.size(); ++index) {
    const Rgb& pixel = bitmap.pixels[index];
    bgra[index] = 0xFF000000u | (static_cast<std::uint32_t>(pixel.r) << 16) |
                  (static_cast<std::uint32_t>(pixel.g) << 8) | static_cast<std::uint32_t>(pixel.b);
  }
  CapturedPicture picture;
  picture.content = {bitmap.width, bitmap.height};
  const CD3D11_TEXTURE2D_DESC description(DXGI_FORMAT_B8G8R8A8_UNORM, bitmap.width, bitmap.height, 1, 1,
                                          D3D11_BIND_SHADER_RESOURCE, D3D11_USAGE_IMMUTABLE);
  const D3D11_SUBRESOURCE_DATA pixels{bgra.data(), bitmap.width * 4, 0};
  winrt::check_hresult(d3d.device->CreateTexture2D(&description, &pixels, picture.texture.put()));
  return picture;
}

// As Windows gives a picture of which only `parts` changed: the texture holds
// those, and whatever it held before everywhere else.
inline CapturedPicture picture_in_parts(const D3DContext& d3d, const Bitmap& bitmap,
                                        const std::vector<FrameRegion>& parts) {
  Bitmap texture(bitmap.width, bitmap.height, {255, 0, 255});
  for (const FrameRegion& part : parts) {
    for (unsigned y = part.y; y < part.y + part.height; ++y) {
      for (unsigned x = part.x; x < part.x + part.width; ++x) {
        texture.at(x, y) = bitmap.nearest(x, y);
      }
    }
  }
  CapturedPicture picture = picture_of(d3d, texture);
  picture.changed = parts;
  return picture;
}

// What the encoder is given, or gives back once decoded: 8-bit planes.
struct Planes {
  unsigned width = 0;
  unsigned height = 0;
  std::vector<std::uint8_t> luma;
  std::vector<std::uint8_t> chroma;  // Cb and Cr in turn

  int y(unsigned x, unsigned row) const { return luma[std::size_t{row} * width + x]; }
  int cb(unsigned x, unsigned row) const { return chroma[std::size_t{row} * width + x * 2]; }
  int cr(unsigned x, unsigned row) const { return chroma[std::size_t{row} * width + x * 2 + 1]; }
};

inline Planes read_back(const D3DContext& d3d, ID3D11Texture2D* texture) {
  D3D11_TEXTURE2D_DESC description{};
  texture->GetDesc(&description);
  description.Usage = D3D11_USAGE_STAGING;
  description.BindFlags = 0;
  description.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  winrt::com_ptr<ID3D11Texture2D> staging;
  winrt::check_hresult(d3d.device->CreateTexture2D(&description, nullptr, staging.put()));
  d3d.context->CopyResource(staging.get(), texture);
  D3D11_MAPPED_SUBRESOURCE mapped{};
  winrt::check_hresult(d3d.context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
  Planes planes{description.Width, description.Height, {}, {}};
  const auto* rows = static_cast<const std::uint8_t*>(mapped.pData);
  for (unsigned row = 0; row < planes.height; ++row) {
    const auto* from = rows + std::size_t{row} * mapped.RowPitch;
    planes.luma.insert(planes.luma.end(), from, from + planes.width);
  }
  for (unsigned row = 0; row < planes.height / 2; ++row) {
    const auto* from = rows + std::size_t{planes.height + row} * mapped.RowPitch;
    planes.chroma.insert(planes.chroma.end(), from, from + planes.width);
  }
  d3d.context->Unmap(staging.get(), 0);
  return planes;
}

// The software adapter too, which a computer without a GPU records with.
inline std::vector<D3DContext> every_adapter() {
  std::vector<D3DContext> adapters{create_d3d_context()};
  if (!adapters.front().is_software_adapter) {
    adapters.push_back(create_d3d_context(true));
  }
  return adapters;
}

inline std::filesystem::path test_file(const wchar_t* name) {
  const auto path = std::filesystem::temp_directory_path() /
                    (L"recorder-host-" + std::to_wstring(GetCurrentProcessId()) + L"-" + name);
  std::error_code ignored;
  std::filesystem::remove(path, ignored);
  return path;
}

// Every picture of a recording, decoded, in the order it is shown.
struct Shown {
  std::int64_t time_hns = 0;
  std::int64_t duration_hns = 0;
  Planes planes;
};

inline constexpr DWORD kVideoStream = static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM);

inline std::vector<Shown> decoded(const std::filesystem::path& path) {
  winrt::com_ptr<IMFSourceReader> reader;
  winrt::check_hresult(MFCreateSourceReaderFromURL(path.c_str(), nullptr, reader.put()));
  winrt::com_ptr<IMFMediaType> type;
  winrt::check_hresult(MFCreateMediaType(type.put()));
  winrt::check_hresult(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
  winrt::check_hresult(type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12));
  winrt::check_hresult(reader->SetCurrentMediaType(kVideoStream, nullptr, type.get()));
  std::vector<Shown> shown;
  for (;;) {
    DWORD flags = 0;
    LONGLONG time = 0;
    winrt::com_ptr<IMFSample> sample;
    winrt::check_hresult(reader->ReadSample(kVideoStream, 0, nullptr, &flags, &time, sample.put()));
    if ((flags & MF_SOURCE_READERF_ENDOFSTREAM) != 0) {
      return shown;
    }
    if (!sample) {
      continue;
    }
    winrt::com_ptr<IMFMediaType> current;
    winrt::check_hresult(reader->GetCurrentMediaType(kVideoStream, current.put()));
    UINT32 width = 0;
    UINT32 height = 0;
    winrt::check_hresult(MFGetAttributeSize(current.get(), MF_MT_FRAME_SIZE, &width, &height));
    winrt::com_ptr<IMFMediaBuffer> buffer;
    winrt::check_hresult(sample->ConvertToContiguousBuffer(buffer.put()));
    BYTE* bytes = nullptr;
    DWORD length = 0;
    winrt::check_hresult(buffer->Lock(&bytes, nullptr, &length));
    // The decoder's rows may run on past the picture, to a whole macroblock.
    CHECK(length >= width * height * 3 / 2);
    Planes planes{width, height, {bytes, bytes + std::size_t{width} * height}, {}};
    const auto* chroma = bytes + length / 3 * 2;
    planes.chroma.assign(chroma, chroma + std::size_t{width} * height / 2);
    buffer->Unlock();
    LONGLONG duration = 0;
    winrt::check_hresult(sample->GetSampleDuration(&duration));
    shown.push_back({time, duration, std::move(planes)});
  }
}

}  // namespace test
