#include "pch.h"

#include <cmath>
#include <fstream>
#include <iterator>
#include <mutex>
#include <powerbase.h>

#include "capture/synthetic_source.h"
#include "pictures.h"
#include "session/media_clock.h"
#include "session/pause_clock.h"
#include "session/picture_schedule.h"
#include "session/recording_session.h"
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

// What a recorder that looks every `look_hns` takes of a screen that shows a
// picture at each of `shown_hns`. Windows hands each one out 10 ms before.
std::vector<PictureSchedule::Shot> taken(PictureSchedule schedule,
                                         const std::vector<std::int64_t>& shown_hns,
                                         std::int64_t until_hns, std::int64_t look_hns = kMs) {
  std::vector<PictureSchedule::Shot> shots;
  std::optional<std::int64_t> fresh;
  auto next = shown_hns.begin();
  for (std::int64_t now = 0; now <= until_hns; now += look_hns) {
    for (;;) {
      const bool arrived = next != shown_hns.end() && *next - 10 * kMs <= now;
      while (const auto shot = schedule.next(fresh, arrived ? std::min(now, *next) : now)) {
        schedule.record(*shot);
        fresh.reset();
        shots.push_back(*shot);
      }
      if (!arrived) {
        break;
      }
      fresh = *next++;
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

TEST(a_recording_takes_a_faster_screen_evenly_however_late_it_is) {
  for (const auto& [hertz, fps, step] :
       {std::tuple{90.0, 60, 2}, {120.0, 60, 2}, {144.0, 60, 2}, {240.0, 60, 3},
        {50.0, 30, 2}, {59.94, 30, 2}, {60.0, 30, 2}, {144.0, 30, 4}}) {
    const auto times = refreshes(hertz, 5);
    for (const std::int64_t look : {kMs, 20 * kMs, 250 * kMs}) {
      const auto shots = taken(schedule_of(fps), times, times.back(), look);
      CHECK(shots.size() >= (times.size() - hertz / 4) / step - 1);
      for (std::size_t index = 0; index < shots.size(); ++index) {
        CHECK(shots[index].time_hns == times[index * step]);
      }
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
  // Of which only `parts` changed.
  void show_parts(double grey, std::int64_t ms, const std::vector<FrameRegion>& parts) {
    CapturedPicture picture =
        picture_in_parts(d3d_, Bitmap(kSize.width, kSize.height, {grey, grey, grey}), parts);
    picture.time_hns = wait_until(ms);
    recorder_.add(picture);
  }
  // Shown at each `ms`, all handed over at `late_ms`.
  void show_late(const std::vector<std::pair<double, std::int64_t>>& shown, std::int64_t late_ms) {
    std::vector<CapturedPicture> pictures;
    for (const auto& [grey, ms] : shown) {
      pictures.push_back(picture_of(d3d_, Bitmap(kSize.width, kSize.height, {grey, grey, grey})));
      pictures.back().time_hns = epoch_ + ms * kMs;
    }
    wait_until(late_ms);
    for (const CapturedPicture& picture : pictures) {
      recorder_.add(picture);
    }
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

struct QuietObserver final : SessionObserver {
  void on_segment_closed(const std::string&, const SegmentInfo&) override {}
  void on_metrics(const std::string&, const SessionMetrics&) override {}
  void on_stream_failed(const std::string&, StreamKind, const HostError&) override {}
  void on_session_failed(const std::string&, const HostError&) override {}
};

std::string text_of(const std::filesystem::path& path) {
  std::ifstream file(path);
  return {std::istreambuf_iterator<char>(file), {}};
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
  CHECK(recording.counts().dropped == 0);  // what nobody was to see is not missing
}

TEST(of_what_a_pause_showed_only_the_last_goes_on_however_late_it_comes) {
  GreyRecording recording(create_d3d_context());
  recording.show(40, 0);
  recording.pause(100);
  recording.resume(200);
  recording.show_late({{250, 120}, {200, 150}, {90, 190}, {140, 240}}, 250);
  recording.end(350);
  check_moments(recording.moments(), {{0, 40}, {100, 90}, {140, 140}});
  CHECK(recording.counts().dropped == 0);
}

TEST(a_recording_puts_its_pictures_together_from_what_changed) {
  for (const D3DContext& d3d : every_adapter()) {
    GreyRecording recording(d3d);
    recording.show(40, 0);
    // The middle, which is looked at, does not change, and then it does.
    recording.show_parts(200, 100, {{0, 0, 60, 60}});
    recording.show_parts(90, 150, {{100, 40, 120, 100}});
    recording.show_parts(140, 200, {{0, 0, 320, 170}});
    recording.show_parts(250, 250, {{0, 175, 320, 5}, {300, 0, 20, 180}});
    // Nothing changed: there is nothing to record.
    recording.show_parts(250, 300, {});
    recording.end(350);
    check_moments(recording.moments(), {{0, 40}, {100, 40}, {150, 90}, {200, 140}, {250, 140}});
    CHECK(recording.counts().captured == 6 && recording.counts().dropped == 0);
  }
}

TEST(pictures_that_come_late_are_each_recorded_for_their_own_moment) {
  GreyRecording recording(create_d3d_context());
  recording.show(40, 0);
  recording.show_late({{70, 100}, {100, 120}, {130, 140}}, 160);
  recording.end(300);
  check_moments(recording.moments(), {{0, 40}, {100, 70}, {120, 100}, {140, 130}});
  CHECK(recording.counts().dropped == 0);
}

TEST(a_recorder_that_is_late_takes_no_more_than_its_frame_rate) {
  // 111 pictures a second for a recording of 60: every second one, and the last.
  GreyRecording recording(create_d3d_context());
  recording.show(40, 0);
  recording.show_late({{60, 100}, {80, 109}, {100, 118}, {120, 127}, {140, 136}, {160, 145}}, 180);
  recording.end(300);
  check_moments(recording.moments(), {{0, 40}, {100, 60}, {118, 100}, {136, 140}, {145, 160}});
}

TEST(without_an_encoder_in_the_graphics_card_a_recording_takes_at_most_30_pictures_a_second) {
  QuietObserver observer;
  for (const std::int64_t asked : {60, 30, 25}) {
    SessionOptions options;
    options.session_id = "session-of-the-processor";
    options.directory = test_file(L"processor");
    options.synthetic_source = true;
    options.displays = {synthetic_displays().front()};
    options.fps_numerator = asked;
    {
      RecordingSession session(options, create_d3d_context(true), observer);
      session.start();
    }
    // The project takes its frame rate from the journal.
    const std::string journal = text_of(options.directory / L"journal.ndjson");
    std::filesystem::remove_all(options.directory);
    const auto rate = "\"frameRateNumerator\":" + std::to_string(std::min<std::int64_t>(asked, 30)) + ",";
    CHECK(journal.find(rate) != std::string::npos);
  }
}

TEST(a_recording_of_all_displays_shows_each_in_its_place_from_the_first_picture_on) {
  QuietObserver observer;
  for (const D3DContext& d3d : every_adapter()) {
    SessionOptions options;
    options.session_id = "session-of-all-displays";
    options.directory = test_file(L"all-displays");
    options.synthetic_source = true;
    options.displays = synthetic_displays();
    options.track_pointer = true;
    {
      RecordingSession session(options, d3d, observer);
      CHECK((session.start().size == FrameSize{2240, 720}));
      std::this_thread::sleep_for(std::chrono::milliseconds(700));
      CHECK(!session.stop().failure);
    }
    const auto shown = decoded(options.directory / L"video-00000.mp4");
    CHECK(shown.size() > 10);
    for (const Shown& picture : shown) {
      // 1280 x 720 pixels, and beside them 960 x 600 whose top is at 120. Each
      // begins with a tile of its own pattern, and the ground comes after it.
      constexpr int kTile = 68;
      constexpr int kGround = 40;
      constexpr int kBlack = 16;
      const auto check = [&](unsigned x, unsigned y, int wanted) {
        CHECK(std::abs(picture.planes.y(x, y) - wanted) <= 4);
      };
      check(40, 40, kTile);
      check(120, 40, kGround);
      check(1320, 60, kBlack);
      check(1320, 160, kTile);
      check(1400, 160, kGround);
    }
    const std::string pointer = text_of(options.directory / kPointerFileName);
    std::filesystem::remove_all(options.directory);
    CHECK(pointer.find("\"width\":2240") != std::string::npos);
    CHECK(pointer.find("\"height\":720") != std::string::npos);
  }
}
