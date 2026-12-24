#include "pch.h"

#include "capture/display_capture.h"

#include "util/host_error.h"

namespace usee::recorder_host {

namespace capture = winrt::Windows::Graphics::Capture;
using winrt::Windows::Graphics::DirectX::DirectXPixelFormat;

namespace {

// One is the newest picture, kept for as long as nothing on the screen changes.
// Windows draws into the others and leaves a picture out when none is free; one
// that is given back takes some refreshes to be used again. With three, one
// picture in fifty was missing; with six, next to none (ADR-017).
constexpr std::int32_t kPoolTextures = 6;

// Windows since 11 24H2 leaves out a picture that comes less than 16 ms after
// the one before, so a screen of 60 Hz lost one whenever a refresh was a hair
// early. Which pictures a recording takes is for its schedule to say (ADR-017).
constexpr std::int64_t kLeastIntervalHns = 40'000;  // 4 ms: each refresh, up to 240 Hz

// IGraphicsCaptureSession5, which this SDK does not know yet. A TimeSpan is an
// integer of 100 ns units.
struct __declspec(uuid("67c0ea62-1f85-5061-925a-239be0ac09cb")) __declspec(novtable)
    SessionWithInterval : ::IInspectable {
  virtual HRESULT __stdcall get_MinUpdateInterval(std::int64_t* hns) noexcept = 0;
  virtual HRESULT __stdcall put_MinUpdateInterval(std::int64_t hns) noexcept = 0;
};

// Gives the frame's texture back to the pool.
struct HeldFrame {
  explicit HeldFrame(capture::Direct3D11CaptureFrame held) : frame(std::move(held)) {}
  ~HeldFrame() {
    try {
      frame.Close();
    } catch (...) {
      // The capture was torn down first; there is no pool to give it back to.
    }
  }

  capture::Direct3D11CaptureFrame frame;
};

}  // namespace

bool DisplayCapture::is_supported() {
  try {
    return capture::GraphicsCaptureSession::IsSupported();
  } catch (...) {
    return false;
  }
}

DisplayCapture::DisplayCapture(const D3DContext& d3d, HMONITOR monitor, bool include_cursor,
                               PictureCallback on_picture, SourceLostCallback on_lost)
    : device_(d3d.capture_device), on_picture_(std::move(on_picture)), on_lost_(std::move(on_lost)) {
  const auto interop =
      winrt::get_activation_factory<capture::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
  check_hr(interop->CreateForMonitor(monitor, winrt::guid_of<capture::IGraphicsCaptureItem>(),
                                     winrt::put_abi(item_)),
           ErrorCategory::capture, "capture.source-unavailable");
  open(include_cursor);
}

DisplayCapture::DisplayCapture(const D3DContext& d3d, HWND window, bool include_cursor,
                               PictureCallback on_picture, SourceLostCallback on_lost)
    : device_(d3d.capture_device), on_picture_(std::move(on_picture)), on_lost_(std::move(on_lost)) {
  const auto interop =
      winrt::get_activation_factory<capture::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
  check_hr(interop->CreateForWindow(window, winrt::guid_of<capture::IGraphicsCaptureItem>(),
                                    winrt::put_abi(item_)),
           ErrorCategory::capture, "capture.source-unavailable");
  open(include_cursor);
}

void DisplayCapture::open(bool include_cursor) {
  pool_size_ = item_.Size();
  // H.264 needs even dimensions; the odd edge pixel is dropped.
  size_ = {static_cast<unsigned>(pool_size_.Width) & ~1u,
           static_cast<unsigned>(pool_size_.Height) & ~1u};
  if (size_.width == 0 || size_.height == 0) {
    throw HostError(ErrorCategory::capture, "capture.source-unavailable", false, "empty source");
  }

  pool_ = capture::Direct3D11CaptureFramePool::CreateFreeThreaded(
      device_, DirectXPixelFormat::B8G8R8A8UIntNormalized, kPoolTextures, pool_size_);
  session_ = pool_.CreateCaptureSession(item_);

  if (winrt::Windows::Foundation::Metadata::ApiInformation::IsPropertyPresent(
          L"Windows.Graphics.Capture.GraphicsCaptureSession", L"IsCursorCaptureEnabled")) {
    session_.IsCursorCaptureEnabled(include_cursor);
  }
  if (const auto session = session_.try_as<SessionWithInterval>()) {
    session->put_MinUpdateInterval(kLeastIntervalHns);
  }

  frame_arrived_ = pool_.FrameArrived(
      winrt::auto_revoke,
      [this](const capture::Direct3D11CaptureFramePool& sender, const auto&) {
        on_frame_arrived(sender);
      });
  closed_ = item_.Closed(winrt::auto_revoke, [this](const auto&, const auto&) {
    if (!stopped_.exchange(true) && on_lost_) {
      on_lost_();
    }
  });
}

DisplayCapture::~DisplayCapture() { stop(); }

void DisplayCapture::start() { session_.StartCapture(); }

void DisplayCapture::stop() noexcept {
  stopped_ = true;
  try {
    frame_arrived_.revoke();
    closed_.revoke();
    if (session_) {
      session_.Close();
      session_ = nullptr;
    }
    if (pool_) {
      pool_.Close();
      pool_ = nullptr;
    }
  } catch (...) {
    // Closing a capture that Windows already tore down is harmless.
  }
}

void DisplayCapture::on_frame_arrived(const capture::Direct3D11CaptureFramePool& pool) {
  try {
    const capture::Direct3D11CaptureFrame frame = pool.TryGetNextFrame();
    if (!frame || stopped_) {
      return;
    }

    const auto content = frame.ContentSize();
    CapturedPicture picture;
    picture.lease = std::make_shared<HeldFrame>(frame);
    const auto access = frame.Surface()
                            .as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
    winrt::check_hresult(
        access->GetInterface(winrt::guid_of<ID3D11Texture2D>(), picture.texture.put_void()));
    picture.content = {static_cast<unsigned>(std::max(content.Width, 0)),
                       static_cast<unsigned>(std::max(content.Height, 0))};
    picture.time_hns = frame.SystemRelativeTime().count();
    on_picture_(picture);

    // The display changed resolution: recreate the pool at the new size. The
    // encoder keeps its original size and takes the region that both cover.
    if (content.Width != pool_size_.Width || content.Height != pool_size_.Height) {
      pool_size_ = content;
      pool.Recreate(device_, DirectXPixelFormat::B8G8R8A8UIntNormalized, kPoolTextures, pool_size_);
    }
  } catch (...) {
    if (!stopped_.exchange(true) && on_lost_) {
      on_lost_();
    }
  }
}

}  // namespace usee::recorder_host
