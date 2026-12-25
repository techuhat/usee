#pragma once

#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <vector>

#include "capture/d3d_context.h"
#include "capture/displays.h"
#include "capture/frame_source.h"
#include "capture/standing_picture.h"

namespace usee::recorder_host {

// All displays as one picture, each where Windows has it and black where there
// is none (ADR-021). Each has a source of its own, which gives its pictures
// whenever it likes, on a thread of its own. The first picture is whole, and
// comes once every display has given one; after it, each of a display's
// pictures is handed on with its place.
class AllDisplays final : public FrameSource {
 public:
  // Opens the source of one display, which hands its pictures to the callback.
  using Open = std::function<std::unique_ptr<FrameSource>(const DisplayInfo& display, PictureCallback)>;

  AllDisplays(const D3DContext& d3d, const std::vector<DisplayInfo>& displays, const Open& open,
              PictureCallback on_picture);
  ~AllDisplays() override;

  FrameSize size() const override { return size_; }
  void start() override;
  void refresh() noexcept override;
  void stop() noexcept override;

 private:
  struct Display {
    FramePoint corner;
    FrameSize size;  // as it was at the start
    bool seen = false;
    std::unique_ptr<FrameSource> source;
  };

  void add(Display& display, CapturedPicture picture);
  // A picture of nothing, to be drawn into.
  CapturedPicture black(FrameSize size) const;

  winrt::com_ptr<ID3D11Device> device_;
  winrt::com_ptr<ID3D11DeviceContext> context_;
  PictureCallback on_picture_;
  FrameSize size_;

  // One display's picture at a time.
  std::mutex mutex_;
  // What the first picture will be; none once it has been given.
  std::optional<StandingPicture> first_;
  // Never changes in number: each source's callback knows its display by address.
  std::vector<Display> displays_;
};

}  // namespace usee::recorder_host
