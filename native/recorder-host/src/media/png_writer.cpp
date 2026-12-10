#include "pch.h"

#include "media/png_writer.h"

#include <wincodec.h>

#include "util/host_error.h"

namespace usee::recorder_host {

namespace {

void check(HRESULT hr) {
  if (FAILED(hr)) {
    throw HostError(ErrorCategory::storage, "storage.screenshot-failed", true, format_hresult(hr));
  }
}

void encode(const std::filesystem::path& path, const std::vector<std::uint8_t>& rows,
            unsigned width, unsigned height, unsigned stride) {
  winrt::com_ptr<IWICImagingFactory> factory;
  check(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                         IID_PPV_ARGS(factory.put())));
  winrt::com_ptr<IWICStream> stream;
  check(factory->CreateStream(stream.put()));
  check(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE));
  winrt::com_ptr<IWICBitmapEncoder> encoder;
  check(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, encoder.put()));
  check(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache));
  winrt::com_ptr<IWICBitmapFrameEncode> frame;
  check(encoder->CreateNewFrame(frame.put(), nullptr));
  check(frame->Initialize(nullptr));
  check(frame->SetSize(width, height));
  WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
  check(frame->SetPixelFormat(&format));
  if (!IsEqualGUID(format, GUID_WICPixelFormat24bppBGR)) {
    check(WINCODEC_ERR_UNSUPPORTEDPIXELFORMAT);
  }
  check(frame->WritePixels(height, stride, static_cast<UINT>(rows.size()),
                           const_cast<BYTE*>(rows.data())));
  check(frame->Commit());
  check(encoder->Commit());
}

}  // namespace

void write_png(const std::filesystem::path& path, const std::uint8_t* bgra, unsigned width,
               unsigned height, unsigned row_pitch) {
  const unsigned stride = (width * 3 + 3) & ~3u;
  std::vector<std::uint8_t> rows(std::size_t{stride} * height);
  for (unsigned y = 0; y < height; ++y) {
    const std::uint8_t* from = bgra + std::size_t{y} * row_pitch;
    std::uint8_t* to = rows.data() + std::size_t{y} * stride;
    for (unsigned x = 0; x < width; ++x) {
      to[x * 3] = from[x * 4];
      to[x * 3 + 1] = from[x * 4 + 1];
      to[x * 3 + 2] = from[x * 4 + 2];
    }
  }
  try {
    // The encoder and its stream close the file as they go out of scope.
    encode(path, rows, width, height, stride);
  } catch (...) {
    std::error_code ignored;
    std::filesystem::remove(path, ignored);
    throw;
  }
}

}  // namespace usee::recorder_host
