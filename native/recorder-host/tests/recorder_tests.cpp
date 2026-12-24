#include "pch.h"

#include <cmath>
#include <mutex>
#include <powerbase.h>

#include "pictures.h"
#include "session/media_clock.h"
#include "session/pause_clock.h"
#include "session/picture_schedule.h"
#include "session/task_queue.h"
#include "session/video_recorder.h"
#include "test_harness.h"
#include "util/utf.h"

using namespace test;
using namespace usee::recorder_host;

namespace {

constexpr std::int64_t kMs = 10'000;

PictureSchedule schedule_of(int fps) {
  return PictureSchedule({kHnsPerSecond / fps, 2 * kHnsPerSecond, 10 * kHnsPerSecond});
}

// What a schedule takes of a screen that shows a picture at each of
// `shown_hns`. Windows hands each one out 10 ms before.
std::vector<PictureSchedule::Shot> taken(PictureSchedule schedule,
                                         const std::vector<std::int64_t>& shown_hns,
                                         std::int64_t until_hns) {
  std::vector<PictureSchedule::Shot> shots;
  std::size_t arrived = 0;
  std::size_t seen = 0;
  for (std::int64_t now = 0; now <= until_hns; now += kMs) {
    while (arrived < shown_hns.size() && shown_hns[arrived] - 10 * kMs <= now) {
      ++arrived;
    }
    for (;;) {
      const auto fresh = arrived > seen ? std::optional(shown_hns[arrived - 1]) : std::nullopt;
      const auto shot = schedule.next(fresh, now);
      if (!shot) {
        break;
      }
      schedule.record(*shot);
      seen = arrived;
      shots.push_back(*shot);
    }
  }
  return shots;
}

// The times of a screen that changes at every one of its `hertz` refreshes.
std::vector<std::int64_t> refreshes(double hertz, double seconds) {
  std::vector<std::int64_t> times;
  for (int index = 0; index < hertz * seconds; ++index) {
    times.push_back(static_cast<std::int64_t>(index / hertz * kHnsPerSecond));
  }
  return times;
}

}  // namespace

TEST(a_recording_takes_every_picture_of_a_screen_of_about_its_rate) {
  for (const double hertz : {50.0, 59.94, 60.0, 60.02, 75.0}) {
    const auto times = refreshes(hertz, 25);
    const auto shots = taken(schedule_of(60), times, times.back());
    CHECK(shots.size() == times.size());
    for (std::size_t index = 0; index < shots.size(); ++index) {
      CHECK(shots[index].time_hns == times[index]);
    }
  }
}

TEST(a_recording_takes_a_faster_screen_evenly) {
  for (const auto& [hertz, fps, step] : {std::tuple{144.0, 60, 2}, {240.0, 60, 3}, {60.0, 30, 2}, {144.0, 30, 4}}) {
    const auto times = refreshes(hertz, 5);
    const auto shots = taken(schedule_of(fps), times, times.back());
    CHECK(shots.size() >= times.size() / step - 1);
    for (std::size_t index = 0; index < shots.size(); ++index) {
      CHECK(shots[index].time_hns == times[index * step]);
    }
  }
}

TEST(the_last_picture_of_a_burst_is_taken_too) {
  // The third comes right after the second and stays: it is what the screen shows from then on.
  const auto shots = taken(schedule_of(60), {0, 100 * kMs, 104 * kMs}, 500 * kMs);
  CHECK(shots.size() == 3);
  CHECK(shots[1].time_hns == 100 * kMs && shots[2].time_hns == 104 * kMs);
}

TEST(a_still_screen_takes_a_picture_a_segment_and_one_keyframe_of_its_last_change) {
  const auto shots = taken(schedule_of(60), {7 * kMs, 500 * kMs, 12'500 * kMs}, 31 * kHnsPerSecond);
  struct Wanted {
    std::int64_t ms;
    std::int64_t segment;
    bool keyframe;
  };
  const std::vector<Wanted> wanted = {
      {0, 0, true},          // the first one shows how the recording began
      {500, 0, false},       //
      {2'000, 0, true},      // what changed, where the filmstrip finds it
      {10'000, 1, true},     // every segment plays on its own
      {12'500, 1, true},     // a change after two seconds is a keyframe itself
      {20'000, 2, true},     //
      {30'000, 3, true},     //
  };
  CHECK(shots.size() == wanted.size());
  for (std::size_t index = 0; index < wanted.size(); ++index) {
    CHECK(shots[index].time_hns == wanted[index].ms * kMs);
    CHECK(shots[index].segment == wanted[index].segment);
    CHECK(shots[index].keyframe == wanted[index].keyframe);
  }
}

TEST(a_picture_that_comes_late_never_goes_back_in_time) {
  PictureSchedule schedule = schedule_of(60);
  schedule.record(*schedule.next(0, 0));
  schedule.record(*schedule.next(300 * kMs, 300 * kMs));
  const auto late = schedule.next(290 * kMs, 330 * kMs);
  CHECK(late && late->time_hns > 300 * kMs && late->time_hns < 302 * kMs);
}

namespace {

// A recorder of small grey pictures, on the clock of the computer: each is
// handed over at the moment it is shown, `ms` after the recording began.
class GreyRecording {
 public:
  explicit GreyRecording(const D3DContext& d3d)
      : d3d_(d3d),
        directory_(test_file(L"recorder")),
        recorder_({directory_, {0, 0, kSize.width, kSize.height}, kSize, 60, 1, 400 * kMs}, d3d, clock_,
                  worker_, events()) {
    epoch_ = qpc_now_hns();
    recorder_.start(epoch_);
  }
  ~GreyRecording() {
    std::error_code ignored;
    std::filesystem::remove_all(directory_, ignored);
  }

  void show(double grey, std::int64_t ms) {
    CapturedPicture picture = picture_of(d3d_, Bitmap(kSize.width, kSize.height, {grey, grey, grey}));
    picture.time_hns = wait_until(ms);
    recorder_.add(picture);
  }
  void pause(std::int64_t ms) { CHECK(clock_.pause(wait_until(ms))); }
  void resume(std::int64_t ms) {
    CHECK(clock_.resume(wait_until(ms)));
    recorder_.wake();
  }
  void end(std::int64_t ms) {
    recorder_.end(clock_.unpaused(wait_until(ms)) - epoch_);
    recorder_.join();
    worker_.drain();
    CHECK(!failed_);
  }

  // What the segments show, and from when, on the recording's clock.
  struct Moment {
    std::int64_t ms;
    int grey;
  };
  // Also checks that the segments follow each other without a gap, each with
  // a file as long as it says.
  std::vector<Moment> moments() const {
    std::vector<Moment> moments;
    std::int64_t end_us = 0;
    for (const SegmentInfo& segment : segments_) {
      CHECK(segment.start_us == end_us);
      end_us = segment.start_us + segment.duration_us;
      const auto shown = decoded(directory_ / segment.file_name);
      CHECK(static_cast<std::int64_t>(shown.size()) == segment.frames);
      for (const Shown& picture : shown) {
        const double level = picture.planes.y(kSize.width / 2, kSize.height / 2);
        moments.push_back({segment.start_us / 1'000 + std::llround(static_cast<double>(picture.time_hns) / kMs),
                           static_cast<int>(std::lround((level - 16) * 255 / 219))});
      }
      const std::int64_t length_us = (shown.back().time_hns + shown.back().duration_hns) / 10;
      CHECK(std::abs(length_us - segment.duration_us) < 1'000);
    }
    return moments;
  }
  const std::vector<SegmentInfo>& segments() const { return segments_; }
  // When a segment's file was made, in ms of the recording.
  std::int64_t opened_ms(int ordinal) const {
    WIN32_FILE_ATTRIBUTE_DATA file{};
    const auto path = directory_ / to_wide(segment_file_name(StreamKind::video, ordinal));
    CHECK(GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &file) != FALSE);
    FILETIME now{};
    GetSystemTimePreciseAsFileTime(&now);
    const std::int64_t age = hns_of(now) - hns_of(file.ftCreationTime);
    return (qpc_now_hns() - age - epoch_) / kMs;
  }
  VideoCounts counts() const { return recorder_.counts(); }

 private:
  static constexpr FrameSize kSize{320, 180};

  static std::int64_t hns_of(const FILETIME& time) {
    return static_cast<std::int64_t>(ULARGE_INTEGER{{time.dwLowDateTime, time.dwHighDateTime}}.QuadPart);
  }
  std::int64_t wait_until(std::int64_t ms) const {
    const std::int64_t due = epoch_ + ms * kMs;
    std::this_thread::sleep_for(std::chrono::microseconds(std::max<std::int64_t>(due - qpc_now_hns(), 0) / 10));
    return due;
  }
  VideoRecorder::Events events() {
    std::filesystem::create_directory(directory_);
    return {[this](const SegmentInfo& segment) { segments_.push_back(segment); },
            [this](const HostError&) { failed_ = true; }, [] {}};
  }

  D3DContext d3d_;
  std::filesystem::path directory_;
  PauseClock clock_;
  std::vector<SegmentInfo> segments_;
  std::atomic<bool> failed_{false};
  std::int64_t epoch_ = 0;
  VideoRecorder recorder_;
  // Its tasks use the recorder.
  TaskQueue worker_;
};

void check_moments(const std::vector<GreyRecording::Moment>& shown,
                   const std::vector<GreyRecording::Moment>& wanted) {
  CHECK(shown.size() == wanted.size());
  for (std::size_t index = 0; index < wanted.size(); ++index) {
    CHECK(std::abs(shown[index].ms - wanted[index].ms) <= 1);
    CHECK(std::abs(shown[index].grey - wanted[index].grey) <= 4);
  }
}

}  // namespace

TEST(a_recording_shows_each_picture_from_its_own_moment) {
  for (const D3DContext& d3d : every_adapter()) {
    GreyRecording recording(d3d);
    recording.show(40, 20);
    recording.show(90, 150);
    recording.show(140, 321);
    recording.end(1'000);
    // Nothing changes after a third of a second: each later segment, of 400 ms, begins with what stands.
    check_moments(recording.moments(), {{0, 40}, {150, 90}, {321, 140}, {400, 140}, {800, 140}});
    CHECK(recording.segments().size() == 3);
    CHECK(recording.segments().back().start_us + recording.segments().back().duration_us == 1'000'000);
    CHECK(recording.counts().captured == 3 && recording.counts().encoded == 5);
    CHECK(recording.counts().dropped == 0);
  }
}

TEST(the_next_segments_file_is_opened_while_a_segment_runs_not_as_it_begins) {
  // Opening an encoder holds up the first picture of the one that just began, on a busy computer by
  // a fifth of a second.
  const D3DContext d3d = create_d3d_context();
  GreyRecording recording(d3d);
  recording.show(40, 0);
  recording.show(90, 250);
  recording.show(140, 500);
  recording.end(700);
  CHECK(recording.segments().size() == 2);
  CHECK(recording.opened_ms(0) < 0);
  CHECK(recording.opened_ms(1) >= 200 && recording.opened_ms(1) < 500);
}

TEST(the_display_stays_on_for_as_long_as_a_recording_runs) {
  // Nobody may touch the mouse during a lecture, and a display that turns off shows nothing.
  const auto kept_on = [] {
    EXECUTION_STATE state = 0;
    CHECK(CallNtPowerInformation(SystemExecutionState, nullptr, 0, &state, sizeof(state)) == 0);
    constexpr EXECUTION_STATE kOn = ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED;
    return (state & kOn) == kOn;
  };
  const bool before = kept_on();  // for another program, such as a video that plays
  GreyRecording recording(create_d3d_context());
  recording.show(40, 0);
  recording.show(90, 100);
  CHECK(kept_on());
  recording.end(200);
  CHECK(kept_on() == before);
}

TEST(nothing_shown_while_a_recording_is_paused_is_in_it) {
  const D3DContext d3d = create_d3d_context();
  GreyRecording recording(d3d);
  recording.show(40, 0);
  recording.pause(200);
  recording.show(250, 300);
  recording.show(90, 400);
  // What the screen shows by then goes on from the moment of the pause.
  recording.resume(500);
  recording.show(140, 600);
  recording.pause(700);
  recording.show(250, 750);
  recording.end(900);
  check_moments(recording.moments(), {{0, 40}, {200, 90}, {300, 140}});
  CHECK(recording.segments().back().start_us + recording.segments().back().duration_us == 400'000);
}
