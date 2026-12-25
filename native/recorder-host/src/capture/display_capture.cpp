#include "pch.h"

#include "capture/display_capture.h"

#include "util/host_error.h"

namespace usee::recorder_host {

namespace capture = winrt::Windows::Graphics::Capture;
using winrt::Windows::Graphics::RectInt32;
using winrt::Windows::Graphics::DirectX::DirectXPixelFormat;

// What this SDK does not know yet, all since Windows 11 24H2.

// IGraphicsCaptureSession5. A TimeSpan is an integer of 100 ns units.
struct __declspec(uuid("67c0ea62-1f85-5061-925a-239be0ac09cb")) __declspec(novtable)
    SessionWithInterval : ::IInspectable {
  virtual HRESULT __stdcall get_MinUpdateInterval(std::int64_t* hns) noexcept = 0;
  virtual HRESULT __stdcall put_MinUpdateInterval(std::int64_t hns) noexcept = 0;
};

// GraphicsCaptureDirtyRegionMode: whether Windows draws all of each picture, or
// only what changed.
enum class PictureMode : std::int32_t { whole = 0, in_parts = 1 };

// IGraphicsCaptureSession4.
struct __declspec(uuid("ae99813c-c257-5759-8ed0-668c9b557ed4")) __declspec(novtable)
    SessionWithParts : ::IInspectable {
  virtual HRESULT __stdcall get_DirtyRegionMode(PictureMode* mode) noexcept = 0;
  virtual HRESULT __stdcall put_DirtyRegionMode(PictureMode mode) noexcept = 0;
};

// IDirect3D11CaptureFrame2. The regions are an IVectorView<RectInt32>.
struct __declspec(uuid("37869cfa-2b48-5ebf-9afb-dffd805defdb")) __declspec(novtable)
    FrameWithParts : ::IInspectable {
  virtual HRESULT __stdcall get_DirtyRegions(void** regions) noexcept = 0;
  virtual HRESULT __stdcall get_DirtyRegionMode(PictureMode* mode) noexcept = 0;
};

namespace {

// One is the newest picture, kept for as long as nothing on the screen changes.
// Windows draws into the others and leaves a picture out when none is free; one
// that is given back takes some refreshes to be used again. With three, one
// picture in fifty was missing; with six, next to none (ADR-017).
constexpr std::int32_t kPoolTextures = 6;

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

// Whether a display shows its picture the way up that Windows draws it.
bool is_upright(HMONITOR monitor) {
  MONITORINFOEXW info{};
  info.cbSize = sizeof(info);
  DEVMODEW mode{};
  mode.dmSize = sizeof(mode);
  return GetMonitorInfoW(monitor, &info) &&
         EnumDisplaySettingsW(info.szDevice, ENUM_CURRENT_SETTINGS, &mode) &&
         mode.dmDisplayOrientation == DMDO_DEFAULT;
}

// What Windows drew of `frame`, a picture of `content`; none if that is all of it.
std::optional<std::vector<FrameRegion>> parts_of(const capture::Direct3D11CaptureFrame& frame,
                                                 FrameSize content) {
  const auto in_parts = frame.try_as<FrameWithParts>();
  PictureMode mode = PictureMode::whole;
  if (!in_parts || FAILED(in_parts->get_DirtyRegionMode(&mode)) || mode == PictureMode::whole) {
    return std::nullopt;
  }
  winrt::Windows::Foundation::Collections::IVectorView<RectInt32> regions{nullptr};
  winrt::check_hresult(in_parts->get_DirtyRegions(winrt::put_abi(regions)));
  std::vector<FrameRegion> parts;
  for (const RectInt32& region : regions) {
    const auto inside = [](std::int64_t edge, unsigned end) {
      return static_cast<unsigned>(std::clamp<std::int64_t>(edge, 0, end));
    };
    const unsigned left = inside(region.X, content.width);
    const unsigned top = inside(region.Y, content.height);
    const unsigned right = inside(std::int64_t{region.X} + region.Width, content.width);
    const unsigned bottom = inside(std::int64_t{region.Y} + region.Height, content.height);
    if (right > left && bottom > top) {
      parts.push_back({left, top, right - left, bottom - top});
    }
  }
  if (std::ranges::find(parts, FrameRegion{0, 0, content.width, content.height}) != parts.end()) {
    return std::nullopt;
  }
  return parts;
}

}  // namespace

bool DisplayCapture::is_supported() {
  try {
    return capture::GraphicsCaptureSession::IsSupported();
  } catch (...) {
    return false;
  }
}

DisplayCapture::DisplayCapture(const D3DContext& d3d, HMONITOR monitor, const Options& options,
                               PictureCallback on_picture, SourceLostCallback on_lost)
    : device_(d3d.capture_device), on_picture_(std::move(on_picture)), on_lost_(std::move(on_lost)) {
  const auto interop =
      winrt::get_activation_factory<capture::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
  check_hr(interop->CreateForMonitor(monitor, winrt::guid_of<capture::IGraphicsCaptureItem>(),
                                     winrt::put_abi(item_)),
           ErrorCategory::capture, "capture.source-unavailable");
  open(options, is_upright(monitor));
}

DisplayCapture::DisplayCapture(const D3DContext& d3d, HWND window, const Options& options,
                               PictureCallback on_picture, SourceLostCallback on_lost)
    : device_(d3d.capture_device), on_picture_(std::move(on_picture)), on_lost_(std::move(on_lost)) {
  const auto interop =
      winrt::get_activation_factory<capture::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
  check_hr(interop->CreateForWindow(window, winrt::guid_of<capture::IGraphicsCaptureItem>(),
                                    winrt::put_abi(item_)),
           ErrorCategory::capture, "capture.source-unavailable");
  open(options, true);
}

void DisplayCapture::open(const Options& options, bool in_parts) {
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
    session_.IsCursorCaptureEnabled(options.include_cursor);
  }
  // Left alone, Windows takes no less than 16 ms, and a screen of 60 Hz loses a
  // picture whenever a refresh is a hair early (ADR-017).
  if (const auto session = session_.try_as<SessionWithInterval>()) {
    session->put_MinUpdateInterval(options.least_interval_hns);
  }
  // In parts only where that was found to be right: nobody has measured a
  // display that is turned, or a pointer that Windows draws (ADR-020).
  if (in_parts && !options.include_cursor) {
    parts_ = session_.try_as<SessionWithParts>();
    in_parts_ = parts_ && SUCCEEDED(parts_->put_DirtyRegionMode(PictureMode::in_parts));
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

DisplayCapture::~DisplayCapture() {
  stop();
  // Windows' capture service can lock itself up over a window that closes while
  // its item is let go, and the call never comes back (seen on build 26300). On
  // a thread of its own it cannot keep a recording from ending.
  std::thread([item = std::exchange(item_, nullptr)]() mutable { item = nullptr; }).detach();
}

void DisplayCapture::start() { session_.StartCapture(); }

void DisplayCapture::refresh() noexcept {
  // The first picture in parts is whole, so switching there and back asks for one.
  if (in_parts_) {
    parts_->put_DirtyRegionMode(PictureMode::whole);
    parts_->put_DirtyRegionMode(PictureMode::in_parts);
  }
}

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
    // For a moment a window that grows is larger than its texture.
    picture.content = {static_cast<unsigned>(std::clamp(content.Width, 0, pool_size_.Width)),
                       static_cast<unsigned>(std::clamp(content.Height, 0, pool_size_.Height))};
    picture.time_hns = frame.SystemRelativeTime().count();
    if (in_parts_) {
      picture.changed = parts_of(frame, picture.content);
      if (picture.changed && !begun_) {
        // The first picture is always whole. Where Windows says it is not, it
        // counts in other pixels than these: do without the parts.
        in_parts_ = false;
        parts_->put_DirtyRegionMode(PictureMode::whole);
        picture.changed.reset();
      }
    }
    begun_ = true;
    on_picture_(picture);

    // The display changed resolution: recreate the pool at the new size. The
    // encoder keeps its original size and takes the region that both cover.
    if (content.Width != pool_size_.Width || content.Height != pool_size_.Height) {
      pool_size_ = content;
      pool.Recreate(device_, DirectXPixelFormat::B8G8R8A8UIntNormalized, kPoolTextures, pool_size_);
      refresh();
    }
  } catch (...) {
    if (!stopped_.exchange(true) && on_lost_) {
      on_lost_();
    }
  }
}

}  // namespace usee::recorder_host
