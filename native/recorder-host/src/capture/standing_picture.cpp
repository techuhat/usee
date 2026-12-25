#include "pch.h"

#include "capture/standing_picture.h"

namespace usee::recorder_host {

namespace {

// More parts than this are drawn as the one rectangle around them.
constexpr std::size_t kMostParts = 32;

unsigned right_of(const FrameRegion& region) { return region.x + region.width; }
unsigned bottom_of(const FrameRegion& region) { return region.y + region.height; }

std::uint64_t area_of(const std::vector<FrameRegion>& parts) {
  std::uint64_t area = 0;
  for (const FrameRegion& part : parts) {
    area += std::uint64_t{part.width} * part.height;
  }
  return area;
}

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
  // What the picture has of the kept region: a window may have been made smaller.
  const FrameRegion there = shared(kept_, {0, 0, picture.content.width, picture.content.height});
  std::vector<FrameRegion> parts;
  for (const FrameRegion& part : *picture.changed) {
    if (const FrameRegion kept = shared(part, there); kept.width > 0) {
      parts.push_back(kept);
    }
  }
  if (parts.empty()) {
    return false;
  }

  const std::vector<FrameRegion> rest = without(there, parts);
  const bool stays = area_of(parts) <= area_of(rest);
  CapturedPicture whole = stays ? *standing_ : picture;
  const CapturedPicture& other = stays ? picture : *standing_;
  {
    // One step for whoever copies the picture meanwhile, for a screenshot.
    const DeviceLock lock(context_.get());
    for (const FrameRegion& part : stays ? parts : rest) {
      const D3D11_BOX box{part.x, part.y, 0, right_of(part), bottom_of(part), 1};
      context_->CopySubresourceRegion(whole.texture.get(), 0, part.x, part.y, 0,
                                      other.texture.get(), 0, &box);
    }
    // One of the two textures goes back to Windows, which may be waiting for it.
    context_->Flush();
  }
  whole.time_hns = picture.time_hns;
  whole.changed.reset();
  standing_ = std::move(whole);

  changes_.insert(changes_.end(), parts.begin(), parts.end());
  if (changes_.size() > kMostParts) {
    changes_ = {around(changes_)};
  }
  return true;
}

}  // namespace usee::recorder_host
