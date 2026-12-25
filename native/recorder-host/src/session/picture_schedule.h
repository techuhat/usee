#pragma once

#include <cstdint>
#include <optional>

namespace usee::recorder_host {

// Which pictures of the screen a recording takes, and when (ADR-017). Windows
// gives a picture whenever the screen changes. The recording takes it for the
// moment it was shown, so that the pointer, which is read on the same clock,
// meets it. It takes no more of them than its frame rate has room for, and the
// last one always. While nothing changes it takes the one that stands again
// only to begin a segment, which has to play on its own, and for a keyframe of
// what changed since the one before, which the editor's filmstrip draws.
//
// All times are the recording's, in 100 ns units.
class PictureSchedule {
 public:
  struct Lengths {
    std::int64_t frame_hns = 0;
    std::int64_t keyframe_hns = 0;
    std::int64_t segment_hns = 0;
  };
  // The newest picture, taken for `time_hns` into segment number `segment`.
  struct Shot {
    std::int64_t time_hns = 0;
    std::int64_t segment = 0;
    bool keyframe = false;
  };

  explicit PictureSchedule(const Lengths& lengths) : lengths_(lengths) {}

  // How long after the last one a picture has to be shown to be taken at once:
  // three quarters of a frame, so that a screen a little faster than the
  // recording is taken whole.
  static constexpr std::int64_t least_gap_hns(std::int64_t frame_hns) { return frame_hns * 3 / 4; }

  // What to take at `now_hns`, if anything. `shown_hns` is when the newest
  // picture was shown, or none if that one has been taken already. A recorder
  // that is late asks for each picture in turn, as of when the next was shown.
  std::optional<Shot> next(std::optional<std::int64_t> shown_hns, std::int64_t now_hns) const;
  // `shot` was taken.
  void record(const Shot& shot);

  // How many more pictures there was room for between the last one and `shot`.
  std::int64_t room_before(const Shot& shot) const;

 private:
  Shot at(std::int64_t time_hns) const;

  Lengths lengths_;
  std::int64_t last_hns_ = -1;  // none yet
  std::int64_t segment_ = -1;
  std::int64_t keyframe_due_hns_ = 0;
  bool changed_ = false;  // since the last keyframe
};

}  // namespace usee::recorder_host
