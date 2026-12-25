#include "pch.h"

#include "capture/standing_picture.h"

namespace usee::recorder_host {

namespace {

// More parts than this are drawn as the one rectangle around them.
constexpr std::size_t kMostParts = 32;

unsigned right_of(const FrameRegion& region) { return region.x + region.width; }
unsigned bottom_of(const FrameRegion& region) { return region.y + region.height; }

// What two regions share; empty if they do not meet.
FrameRegion shared(const FrameRegion& a, const FrameRegion& b) {
  const unsigned left = std::max(a.x, b.x);
  const unsigned top = std::max(a.y, b.y);
  const unsigned right = std::min(right_of(a), right_of(b));
  const unsigned bottom = std::min(bottom_of(a), bottom_of(b));
  return right > left && bottom > top ? FrameRegion{left, top, right - left, bottom - top}
                                      : FrameRegion{};
}

FrameRegion around(const std::vector<FrameRegion>& parts) {
  FrameRegion all = parts.front();
  for (const FrameRegion& part : parts) {
    const unsigned left = std::min(all.x, part.x);
    const unsigned top = std::min(all.y, part.y);
    all = {left, top, std::max(right_of(all), right_of(part)) - left,
           std::max(bottom_of(all), bottom_of(part)) - top};
  }
  return all;
}

// What is left of `whole` without `parts`, in rectangles that do not overlap.
std::vector<FrameRegion> without(const FrameRegion& whole, const std::vector<FrameRegion>& parts) {
  std::vector<FrameRegion> rest{whole};
  for (const FrameRegion& part : parts) {
    std::vector<FrameRegion> next;
    for (const FrameRegion& piece : rest) {
      const FrameRegion hole = shared(piece, part);
      if (hole.width == 0) {
        next.push_back(piece);
        continue;
      }
      // Above and below the hole, then to its left and right.
      const FrameRegion around_it[] = {
          {piece.x, piece.y, piece.width, hole.y - piece.y},
          {piece.x, bottom_of(hole), piece.width, bottom_of(piece) - bottom_of(hole)},
          {piece.x, hole.y, hole.x - piece.x, hole.height},
          {right_of(hole), hole.y, right_of(piece) - right_of(hole), hole.height}};
      for (const FrameRegion& side : around_it) {
        if (side.width > 0 && side.height > 0) {
          next.push_back(side);
        }
      }
    }
    rest = std::move(next);
  }
  return rest;
}

}  // namespace

bool StandingPicture::update(const CapturedPicture& picture) {
  if (!picture.changed) {
    standing_ = picture;
    changes_ = {kept_};
    return true;
  }
  if (!standing_) {
    return false;  // a part of a picture nobody has seen; a source begins with a whole one
  }
  // What a picture has of the kept region: a window may have been made smaller.
  const auto kept_of = [&](const CapturedPicture& of) {
    return shared(kept_, {0, 0, of.content.width, of.content.height});
  };
  std::vector<FrameRegion> parts;
  for (const FrameRegion& part : *picture.changed) {
    if (const FrameRegion kept = shared(part, kept_of(picture)); kept.width > 0) {
      parts.push_back(kept);
    }
  }
  if (parts.empty()) {
    return false;
  }

  if (!own_) {
    own_ = create_frame_texture(device_.get(), right_of(kept_), bottom_of(kept_));
  }
  const auto copy = [&](const CapturedPicture& from, const std::vector<FrameRegion>& regions) {
    for (const FrameRegion& region : regions) {
      const D3D11_BOX box{region.x, region.y, 0, right_of(region), bottom_of(region), 1};
      context_->CopySubresourceRegion(own_.get(), 0, region.x, region.y, 0, from.texture.get(), 0, &box);
    }
  };
  {
    // One step for whoever copies the picture meanwhile, for a screenshot.
    const DeviceLock lock(context_.get());
    if (standing_->texture != own_) {
      copy(*standing_, without(kept_of(*standing_), parts));
    }
    copy(picture, parts);
    // The source's textures go back to it, and it may be waiting for them.
    context_->Flush();
  }
  standing_ = CapturedPicture{own_, picture.content, picture.time_hns};

  changes_.insert(changes_.end(), parts.begin(), parts.end());
  if (changes_.size() > kMostParts) {
    changes_ = {around(changes_)};
  }
  return true;
}

}  // namespace usee::recorder_host
