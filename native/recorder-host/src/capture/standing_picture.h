#pragma once

#include <optional>
#include <vector>

#include "capture/d3d_context.h"
#include "capture/frame_source.h"

namespace usee::recorder_host {

// What a source shows now, all of it, put together from pictures that hold no
// more than what changed (ADR-020). A whole picture stands in the texture it
// came in. The first part after it moves it into a texture of the host's own,
// where the parts are put: Windows takes no notice of what is written into its
// textures, and reports no error. The picture of one display among several goes
// to where that display is (ADR-021). Only the kept region is looked after.
class StandingPicture {
 public:
  StandingPicture(const D3DContext& d3d, FrameRegion kept)
      : device_(d3d.device), context_(d3d.context), kept_(kept) {}

  // Takes over what `picture` changes: false if nothing that is kept.
  bool update(const CapturedPicture& picture);

  // None before the first one. As of its last change, so its time may be long ago.
  const std::optional<CapturedPicture>& picture() const noexcept { return standing_; }
  // Where the kept region has changed since the last call. The parts may overlap.
  std::vector<FrameRegion> take_changes() { return std::exchange(changes_, {}); }

 private:
  winrt::com_ptr<ID3D11Device> device_;
  winrt::com_ptr<ID3D11DeviceContext> context_;
  FrameRegion kept_;
  winrt::com_ptr<ID3D11Texture2D> own_;  // none before the first part
  std::optional<CapturedPicture> standing_;
  std::vector<FrameRegion> changes_;
};

}  // namespace usee::recorder_host
