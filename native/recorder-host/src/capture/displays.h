#pragma once

#include <string>
#include <string_view>
#include <vector>

#include "capture/frame_source.h"

namespace usee::recorder_host {

struct DisplayInfo {
  // "display-<8 hex>", stable while the display topology is unchanged.
  std::string id;
  // "Display 1"; the GDI device name stays inside the host.
  std::string name;
  HMONITOR monitor = nullptr;
  RECT bounds{};
  bool is_primary = false;
  // Stands for every display at once (ADR-021), and has no monitor of its own.
  bool is_all = false;
  int refresh_rate_hz = 0;
};

std::vector<DisplayInfo> enumerate_displays();

// The rectangle around all of `displays`, of which there is at least one.
RECT bounds_of(const std::vector<DisplayInfo>& displays);
inline FrameSize size_of(const RECT& bounds) {
  return {static_cast<unsigned>(bounds.right - bounds.left),
          static_cast<unsigned>(bounds.bottom - bounds.top)};
}

// All of `displays` as one more to choose from.
DisplayInfo all_of(const std::vector<DisplayInfo>& displays, std::string_view id);

// FNV-1a over UTF-16 code units, formatted as 8 lowercase hex digits. Used to
// derive opaque, stable device IDs without exposing device names.
std::string stable_id(std::string_view prefix, std::wstring_view key);

}  // namespace usee::recorder_host
