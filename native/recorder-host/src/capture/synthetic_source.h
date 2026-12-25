#pragma once

#include <array>
#include <atomic>
#include <thread>

#include "capture/d3d_context.h"
#include "capture/displays.h"
#include "capture/frame_source.h"

namespace usee::recorder_host {

// A test pattern on a screen of 60 Hz: a checkerboard with a box that moves a
// step every 250 ms after start(). It gives a picture at each refresh for two
// seconds, then for two seconds only when the box moves, as Windows does while
// little changes; and as Windows does, it draws no more of each than what
// changed (ADR-020). It exercises the whole encode, segment and journal pipeline
// without touching the user's screen, so CI and automated tests never capture
// real content, and shows the same picture at the same moment of every
// recording, so tests can compare frames (docs/testing.md).
class SyntheticSource final : public FrameSource {
 public:
  SyntheticSource(const D3DContext& d3d, PictureCallback on_picture, FrameSize size);
  ~SyntheticSource() override;

  FrameSize size() const override { return size_; }
  void start() override;
  void refresh() noexcept override { whole_ = true; }
  void stop() noexcept override;

 private:
  // One texture to draw into while no picture of it is kept.
  struct Canvas {
    winrt::com_ptr<ID3D11Texture2D> texture;
    winrt::com_ptr<ID3D11RenderTargetView> target;
  };

  void run();

  winrt::com_ptr<ID3D11Device> device_;
  winrt::com_ptr<ID3D11DeviceContext1> context_;
  std::array<std::shared_ptr<Canvas>, 3> canvases_;
  PictureCallback on_picture_;
  FrameSize size_;
  std::int64_t origin_hns_ = 0;
  std::atomic<bool> whole_{true};  // the next picture is to hold all of it
  std::atomic<bool> running_{false};
  std::thread thread_;
};

// The displays there are for tests: the usual one, of 1280 x 720 pixels, and to
// its right one of 960 x 600 whose bottom edge is level with it.
std::vector<DisplayInfo> synthetic_displays();

}  // namespace usee::recorder_host
