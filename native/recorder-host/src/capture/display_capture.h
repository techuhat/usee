#pragma once

#include <atomic>

#include <winrt/Windows.Graphics.Capture.h>

#include "capture/d3d_context.h"
#include "capture/frame_source.h"

namespace usee::recorder_host {

struct SessionWithParts;

// Windows Graphics Capture of one monitor or one window (ADR-009). Pictures
// arrive on a free-threaded frame pool, so the callback runs off any UI
// thread; it must stay short. Windows shows its capture border while
// recording; the host never bypasses it. Where Windows can, it draws no more of
// a picture than what changed (ADR-020).
class DisplayCapture final : public FrameSource {
 public:
  struct Options {
    bool include_cursor = false;  // Windows draws the pointer into the pictures
    // Windows leaves out a picture that comes sooner after the one before; the
    // last one of several still comes, later.
    std::int64_t least_interval_hns = 0;
  };

  DisplayCapture(const D3DContext& d3d, HMONITOR monitor, const Options& options,
                 PictureCallback on_picture, SourceLostCallback on_lost);
  // A window as Windows composes it, its frame included. Windows refuses some
  // windows (protected content); that is `capture.source-unavailable`.
  DisplayCapture(const D3DContext& d3d, HWND window, const Options& options,
                 PictureCallback on_picture, SourceLostCallback on_lost);
  ~DisplayCapture() override;

  FrameSize size() const override { return size_; }
  void start() override;
  void refresh() noexcept override;
  void stop() noexcept override;

  static bool is_supported();

 private:
  void open(const Options& options, bool in_parts);
  void on_frame_arrived(const winrt::Windows::Graphics::Capture::Direct3D11CaptureFramePool& pool);

  winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice device_{nullptr};
  winrt::Windows::Graphics::Capture::GraphicsCaptureItem item_{nullptr};
  winrt::Windows::Graphics::Capture::Direct3D11CaptureFramePool pool_{nullptr};
  winrt::Windows::Graphics::Capture::GraphicsCaptureSession session_{nullptr};
  winrt::Windows::Graphics::Capture::Direct3D11CaptureFramePool::FrameArrived_revoker
      frame_arrived_;
  winrt::Windows::Graphics::Capture::GraphicsCaptureItem::Closed_revoker closed_;
  winrt::Windows::Graphics::SizeInt32 pool_size_{};
  FrameSize size_{};
  PictureCallback on_picture_;
  SourceLostCallback on_lost_;
  std::atomic<bool> stopped_{false};

  // None when each picture holds all of the source.
  winrt::com_ptr<SessionWithParts> parts_;
  std::atomic<bool> in_parts_{false};
  bool begun_ = false;  // the callback's thread only
};

}  // namespace usee::recorder_host
