#pragma once

#include <mutex>
#include <optional>

#include "capture/frame_source.h"

namespace usee::recorder_host {

// The newest picture for the encoder, and whether it arrived since the last time.
struct StoredPicture {
  CapturedPicture picture;
  bool fresh = false;
};

// Keeps the newest captured picture. Capture publishes at whatever rate
// pictures arrive; the encoder takes it once per output tick. Only one is ever
// kept, in the source's own texture, so memory stays bounded no matter how fast
// capture runs or how slow encoding gets.
class FrameStore {
 public:
  // Capture thread.
  void publish(const CapturedPicture& picture);

  // Encoder thread. None until the first picture has arrived.
  std::optional<StoredPicture> take_latest();

  // Any thread: the newest picture, for a screenshot; the encoder still sees it as new.
  std::optional<CapturedPicture> latest() const;

 private:
  mutable std::mutex mutex_;
  std::optional<CapturedPicture> latest_;
  bool fresh_ = false;
};

}  // namespace usee::recorder_host
