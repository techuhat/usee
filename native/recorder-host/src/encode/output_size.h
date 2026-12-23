#pragma once

#include <algorithm>
#include <cstdint>

#include "capture/frame_source.h"

namespace usee::recorder_host {

// The largest size that fits `bounds` with `source`'s aspect ratio, rounded
// down to even dimensions for H.264. Sources that already fit keep their size.
inline FrameSize fit_within(FrameSize source, FrameSize bounds) {
  if (source.width <= bounds.width && source.height <= bounds.height) {
    return {source.width & ~1u, source.height & ~1u};
  }
  const auto even = [](std::uint64_t value) {
    return std::max(2u, static_cast<unsigned>(value) & ~1u);
  };
  // Integer arithmetic throughout: no rounding drift on exact ratios such as 4K → 1080p.
  if (std::uint64_t{source.width} * bounds.height >= std::uint64_t{bounds.width} * source.height) {
    return {even(bounds.width), even(std::uint64_t{source.height} * bounds.width / source.width)};
  }
  return {even(std::uint64_t{source.width} * bounds.height / source.height), even(bounds.height)};
}

}  // namespace usee::recorder_host
