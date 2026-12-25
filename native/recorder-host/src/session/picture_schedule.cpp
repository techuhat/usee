#include "pch.h"

#include "session/picture_schedule.h"

namespace usee::recorder_host {

namespace {

// The closest two pictures get in the file, whatever their times say.
constexpr std::int64_t kLeastHns = 10'000;  // 1 ms
// How long a picture of a busy computer may take to arrive after it was shown.
constexpr std::int64_t kOnItsWayHns = 1'000'000;  // 100 ms

}  // namespace

PictureSchedule::Shot PictureSchedule::at(std::int64_t time_hns) const {
  const std::int64_t segment = time_hns / lengths_.segment_hns;
  return {time_hns, segment, segment != segment_ || time_hns >= keyframe_due_hns_};
}

std::optional<PictureSchedule::Shot> PictureSchedule::next(std::optional<std::int64_t> shown_hns,
                                                           std::int64_t now_hns) const {
  if (last_hns_ < 0) {
    // It shows how the recording began, though Windows took a moment to give it.
    return shown_hns ? std::optional(at(0)) : std::nullopt;
  }
  if (shown_hns) {
    // One that comes sooner waits for the next, and is taken after all when
    // there is none. A screen that keeps changing shows the next one before a
    // frame and a half is over, whatever its rate.
    if (*shown_hns - last_hns_ >= least_gap_hns(lengths_.frame_hns) ||
        now_hns - last_hns_ >= lengths_.frame_hns * 3 / 2) {
      return at(std::max(*shown_hns, last_hns_ + kLeastHns));
    }
    return std::nullopt;
  }
  const std::int64_t segment_end = (segment_ + 1) * lengths_.segment_hns;
  const std::int64_t wanted = changed_ ? std::min(keyframe_due_hns_, segment_end) : segment_end;
  return now_hns >= wanted + kOnItsWayHns ? std::optional(at(wanted)) : std::nullopt;
}

void PictureSchedule::record(const Shot& shot) {
  last_hns_ = shot.time_hns;
  segment_ = shot.segment;
  changed_ = !shot.keyframe;
  if (shot.keyframe) {
    keyframe_due_hns_ = (shot.time_hns / lengths_.keyframe_hns + 1) * lengths_.keyframe_hns;
  }
}

std::int64_t PictureSchedule::room_before(const Shot& shot) const {
  if (last_hns_ < 0) {
    return 0;
  }
  const std::int64_t frames =
      (shot.time_hns - last_hns_ + lengths_.frame_hns / 2) / lengths_.frame_hns;
  return std::max<std::int64_t>(frames - 1, 0);
}

}  // namespace usee::recorder_host
