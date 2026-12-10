#pragma once

#include <cstdint>
#include <filesystem>

namespace usee::recorder_host {

// Writes a BGRA picture, its rows `row_pitch` bytes apart, as an opaque
// 24-bit PNG: a window may leave its alpha undefined. Throws HostError
// (storage.screenshot-failed) and leaves no file behind.
void write_png(const std::filesystem::path& path, const std::uint8_t* bgra, unsigned width,
               unsigned height, unsigned row_pitch);

}  // namespace usee::recorder_host
