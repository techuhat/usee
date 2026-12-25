#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <vector>

#include <winrt/base.h>

namespace usee::recorder_host {

struct FrameSize {
  unsigned width = 0;
  unsigned height = 0;

  bool operator==(const FrameSize&) const = default;
};

// A rectangle of a frame, in its pixels.
struct FrameRegion {
  unsigned x = 0;
  unsigned y = 0;
  unsigned width = 0;
  unsigned height = 0;

  bool operator==(const FrameRegion&) const = default;
};

// A place in a picture, in its pixels.
struct FramePoint {
  unsigned x = 0;
  unsigned y = 0;
};

// One picture of a source. The source has only a few textures to give, and each
// picture that is kept holds one of them.
struct CapturedPicture {
  winrt::com_ptr<ID3D11Texture2D> texture;
  FrameSize content;            // how much of the texture, from its corner, is the picture
  std::int64_t time_hns = 0;    // when Windows shows it, on the QPC timeline
  std::shared_ptr<void> lease;  // gives the texture back once the last copy is gone
  // Where it may differ from the picture before it; only there does the texture
  // hold it (ADR-020). None given: the texture holds all of it.
  std::optional<std::vector<FrameRegion>> changed;
  // Where in the source's picture this one's corner is, when it holds no more
  // than one display of several (ADR-021). None given: it is all of the source.
  std::optional<FramePoint> place;
};

// Receives each new picture on the source's own thread.
using PictureCallback = std::function<void(const CapturedPicture& picture)>;

// Called once if the source disappears (display unplugged, device lost).
using SourceLostCallback = std::function<void()>;

class FrameSource {
 public:
  virtual ~FrameSource() = default;
  virtual FrameSize size() const = 0;
  virtual void start() = 0;
  // Has the next picture hold all of it, however little changes. Any thread.
  virtual void refresh() noexcept = 0;
  virtual void stop() noexcept = 0;
};

}  // namespace usee::recorder_host
