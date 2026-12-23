#include "pch.h"

#include "session/frame_store.h"

namespace usee::recorder_host {

void FrameStore::publish(const CapturedPicture& picture) {
  std::lock_guard lock(mutex_);
  latest_ = picture;
  fresh_ = true;
}

std::optional<StoredPicture> FrameStore::take_latest() {
  std::lock_guard lock(mutex_);
  if (!latest_) {
    return std::nullopt;
  }
  return StoredPicture{*latest_, std::exchange(fresh_, false)};
}

std::optional<CapturedPicture> FrameStore::latest() const {
  std::lock_guard lock(mutex_);
  return latest_;
}

}  // namespace usee::recorder_host
