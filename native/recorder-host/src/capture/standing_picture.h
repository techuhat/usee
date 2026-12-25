#pragma once

#include <optional>
#include <vector>

#include "capture/d3d_context.h"
#include "capture/frame_source.h"

namespace usee::recorder_host {

// What a source shows now, all of it, put together from pictures that hold no
// more than what changed (ADR-020). It is always one of the source's own
// textures: a small change is copied into it, and a large one takes its place
// after what did not change has been copied over, so a picture never costs
// more than half of it to copy. Only the kept region is looked after.
class StandingPicture {
 public:
  StandingPicture(const D3DContext& d3d, FrameRegion kept) : context_(d3d.context), kept_(kept) {}

  // Takes over what `picture` changes: false if nothing that is kept.
  bool update(const CapturedPicture& picture);

  // None before the first one. As of its last change, so its time may be long ago.
  const std::optional<CapturedPicture>& picture() const noexcept { return standing_; }
  // Where the kept region has changed since the last call. The parts may overlap.
  std::vector<FrameRegion> take_changes() { return std::exchange(changes_, {}); }

 private:
  winrt::com_ptr<ID3D11DeviceContext> context_;
  FrameRegion kept_;
  std::optional<CapturedPicture> standing_;
  std::vector<FrameRegion> changes_;
};

}  // namespace usee::recorder_host
