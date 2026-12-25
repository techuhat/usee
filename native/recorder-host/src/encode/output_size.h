#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <utility>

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

// The size of `source`'s shape with as many pixels as `screen`, but no larger
// than the source, and with no side over 3840, which every graphics card that
// encodes H.264 at 4K takes.
inline FrameSize with_the_pixels_of(FrameSize source, FrameSize screen) {
  const double ratio = static_cast<double>(source.width) / source.height;
  const double pixels = static_cast<double>(screen.width) * screen.height;
  const double width = std::min({static_cast<double>(source.width), std::sqrt(pixels * ratio), 3840.0,
                                 3840 * ratio});
  const auto even = [](double side) { return std::max(2u, static_cast<unsigned>(std::lround(side)) & ~1u); };
  return {even(width), even(width / ratio)};
}

// The sizes a recording of `source` can have, the largest first: its own up to
// 4K, then what fits 1440p and 1080p, on their side for a picture that stands.
// Little would be left in those of one wider than any screen, such as that of
// two displays side by side: it gets as many pixels as they have (ADR-021).
inline std::array<FrameSize, 3> recording_sizes(FrameSize source) {
  const auto [shorter, longer] = std::minmax(source.width, source.height);
  const bool wide = 5 * std::uint64_t{longer} > 12 * std::uint64_t{shorter};
  std::array<FrameSize, 3> sizes{{{3840, 2160}, {2560, 1440}, {1920, 1080}}};
  for (FrameSize& size : sizes) {
    if (source.height > source.width) {
      std::swap(size.width, size.height);
    }
    size = wide ? with_the_pixels_of(source, size) : fit_within(source, size);
  }
  return sizes;
}

// Whether an encoder that says it processes this many macroblocks a second, of
// 16 x 16 pixels, keeps up with pictures of `size` at this frame rate. It says
// what it reaches at its best, so it gets twice the time: on battery power, or
// next to busy programs, it reaches about half (ADR-018).
constexpr bool keeps_up(std::uint64_t macroblocks_per_second, FrameSize size,
                        std::int64_t fps_numerator, std::int64_t fps_denominator) {
  const std::uint64_t macroblocks =
      std::uint64_t{(size.width + 15) / 16} * ((size.height + 15) / 16);
  return 2 * macroblocks * static_cast<std::uint64_t>(fps_numerator) <=
         macroblocks_per_second * static_cast<std::uint64_t>(fps_denominator);
}

}  // namespace usee::recorder_host
