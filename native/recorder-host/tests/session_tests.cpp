#include "pch.h"

#include "capture/displays.h"
#include "session/media_clock.h"
#include "session/pause_clock.h"
#include "session/segment_naming.h"
#include "util/host_config.h"
#include "test_harness.h"

using namespace usee::recorder_host;

TEST(frame_times_are_exact_for_integer_and_ntsc_rates) {
  CHECK(frame_time_hns(0, 60, 1) == 0);
  CHECK(frame_time_hns(1, 60, 1) == 166'666);
  CHECK(frame_time_hns(60, 60, 1) == kHnsPerSecond);
  CHECK(frame_time_hns(600, 60, 1) == 10 * kHnsPerSecond);
  // 59.94 fps: 60000 frames take exactly 1001 seconds.
  CHECK(frame_time_hns(60'000, 60'000, 1001) == 1001 * kHnsPerSecond);
}

TEST(audio_frame_durations_convert_exactly) {
  CHECK(audio_frames_to_hns(48'000, 48'000) == kHnsPerSecond);
  CHECK(audio_frames_to_hns(480, 48'000) == 100'000);
  CHECK(hns_to_us(166'666) == 16'666);
}

TEST(segment_file_names_sort_in_recording_order) {
  CHECK(segment_file_name(StreamKind::video, 0) == "video-00000.mp4");
  CHECK(segment_file_name(StreamKind::audio, 12) == "audio-00012.m4a");
  CHECK(segment_file_name(StreamKind::video, 9) < segment_file_name(StreamKind::video, 10));
}

TEST(stable_ids_are_opaque_and_deterministic) {
  const std::string id = stable_id("display", L"\\\\.\\DISPLAY1");
  CHECK(id.size() == std::string("display-").size() + 8);
  CHECK(id.rfind("display-", 0) == 0);
  CHECK(id == stable_id("display", L"\\\\.\\DISPLAY1"));
  CHECK(id != stable_id("display", L"\\\\.\\DISPLAY2"));
  CHECK(id.find('\\') == std::string::npos);
}

TEST(all_displays_are_the_rectangle_around_each) {
  DisplayInfo beside;
  beside.bounds = {-1080, -200, 0, 1720};
  beside.refresh_rate_hz = 144;
  DisplayInfo primary;
  primary.bounds = {0, 0, 2560, 1440};
  primary.is_primary = true;
  primary.refresh_rate_hz = 60;
  const DisplayInfo all = all_of({beside, primary}, "all-displays");
  CHECK(all.id == "all-displays" && all.is_all && !all.is_primary);
  CHECK(all.bounds.left == -1080 && all.bounds.top == -200);
  CHECK(all.bounds.right == 2560 && all.bounds.bottom == 1720);
  CHECK(all.refresh_rate_hz == 144);
}

TEST(launch_configuration_is_validated) {
  CHECK(is_valid_pipe_name(L"\\\\.\\pipe\\usee-recorder-0123456789abcdef0123456789abcdef"));
  CHECK(!is_valid_pipe_name(L"\\\\.\\pipe\\usee-recorder-0123"));
  CHECK(!is_valid_pipe_name(L"\\\\.\\pipe\\other-0123456789abcdef0123456789abcdef"));
  CHECK(!is_valid_pipe_name(L"\\\\.\\pipe\\usee-recorder-0123456789ABCDEF0123456789abcdef"));

  CHECK(is_valid_token(std::string(64, 'a')));
  CHECK(!is_valid_token(std::string(63, 'a')));
  CHECK(!is_valid_token(std::string(64, 'g')));

  CHECK(tokens_equal("abc", "abc"));
  CHECK(!tokens_equal("abc", "abd"));
  CHECK(!tokens_equal("abc", "abcd"));
}

TEST(staging_root_must_be_a_local_directory) {
  const auto temp = std::filesystem::temp_directory_path();
  CHECK(is_acceptable_staging_root(temp));
  CHECK(!is_acceptable_staging_root(L"\\\\server\\share\\staging"));
  CHECK(!is_acceptable_staging_root(L"\\\\?\\C:\\staging"));
  CHECK(!is_acceptable_staging_root(L"relative\\staging"));
  CHECK(!is_acceptable_staging_root(temp / L"does-not-exist-7f3a"));
}

TEST(session_directories_stay_inside_the_staging_root) {
  const std::filesystem::path root = L"C:\\staging";
  CHECK(session_directory(root, "abc-123") == root / L"abc-123");
  CHECK_THROWS_AS(session_directory(root, ".."), std::invalid_argument);
  CHECK_THROWS_AS(session_directory(root, "a/../../b"), std::invalid_argument);
  CHECK_THROWS_AS(session_directory(root, "C:"), std::invalid_argument);
}

TEST(pause_clock_takes_each_pause_out_of_later_times) {
  PauseClock clock;
  CHECK(!clock.paused());
  CHECK(clock.unpaused(1'000) == 1'000);
  CHECK(clock.pause(2'000));
  CHECK(!clock.pause(2'500));  // already paused
  CHECK(clock.paused());
  // Time stands still inside a pause and is not recorded there.
  CHECK(clock.unpaused(2'000) == 2'000);
  CHECK(clock.unpaused(4'000) == 2'000);
  CHECK(!clock.recorded(4'000).has_value());
  CHECK(clock.recorded(1'999) == 1'999);
  CHECK(clock.resume(5'000));
  CHECK(!clock.resume(5'500));  // not paused
  CHECK(!clock.paused());
  // After the Resume it follows straight on from the Pause.
  CHECK(clock.unpaused(5'000) == 2'000);
  CHECK(clock.recorded(6'000) == 3'000);
  CHECK(clock.pause(8'000));
  CHECK(clock.resume(9'000));
  CHECK(clock.unpaused(10'000) == 6'000);
  // Times before a pause keep their place.
  CHECK(clock.unpaused(1'500) == 1'500);
  CHECK(clock.unpaused(7'000) == 4'000);
}

TEST(pause_clock_keeps_the_audio_captured_outside_pauses) {
  constexpr std::int64_t kFrame = kHnsPerSecond / 48'000;  // about 208 hns
  PauseClock clock;
  // No pause: all of it, where it was captured.
  auto kept = clock.keep_audio(10'000'000, 480);
  CHECK(kept.skip == 0 && kept.count == 480 && kept.unpaused_hns == 10'000'000);

  // A packet that runs into the pause keeps the frames before it.
  CHECK(clock.pause(20'000'000));
  kept = clock.keep_audio(20'000'000 - 100 * kFrame, 480);
  CHECK(kept.skip == 0);
  CHECK(kept.count >= 100 && kept.count <= 101);
  // A packet inside the pause keeps nothing.
  CHECK(clock.keep_audio(25'000'000, 480).count == 0);

  // After the Resume, the frames captured before it are skipped and the rest
  // follow on from the Pause.
  CHECK(clock.resume(30'000'000));
  kept = clock.keep_audio(30'000'000 - 200 * kFrame, 480);
  CHECK(kept.skip >= 199 && kept.skip <= 201);
  CHECK(kept.skip + kept.count == 480);
  CHECK(kept.unpaused_hns >= 20'000'000 && kept.unpaused_hns < 20'000'000 + kFrame);
  kept = clock.keep_audio(31'000'000, 480);
  CHECK(kept.skip == 0 && kept.count == 480 && kept.unpaused_hns == 21'000'000);
  // A late packet from before the pause keeps its place too.
  kept = clock.keep_audio(15'000'000, 480);
  CHECK(kept.skip == 0 && kept.count == 480 && kept.unpaused_hns == 15'000'000);
}
