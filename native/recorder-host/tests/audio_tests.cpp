#include "pch.h"

#include <cstdlib>

#include "audio/audio_mixer.h"
#include "audio/synthetic_audio_source.h"
#include "session/media_clock.h"
#include "test_harness.h"

using namespace usee::recorder_host;

namespace {

constexpr std::int64_t kEpoch = 50'000'000;  // any QPC time, in hns

// The first QPC time (hns) that falls in session audio frame `frame`.
std::int64_t at_frame(std::int64_t frame) {
  return kEpoch + (frame * kHnsPerSecond + kAudioSampleRate - 1) / kAudioSampleRate;
}

std::vector<std::int16_t> constant(std::uint32_t frames, std::int16_t value) {
  return std::vector<std::int16_t>(static_cast<std::size_t>(frames) * kAudioChannels, value);
}

// The left channel of frame `frame` in interleaved `samples`.
std::int16_t left(const std::vector<std::int16_t>& samples, std::int64_t frame) {
  return samples.at(static_cast<std::size_t>(frame) * kAudioChannels);
}

}  // namespace

TEST(synthetic_system_audio_is_a_tone_for_the_second_half_of_each_second) {
  for (std::int64_t frame = 0; frame < kAudioSampleRate / 2; frame += 97) {
    CHECK(synthetic_system_sample(frame) == 0);
  }
  int loudest = 0;
  for (std::int64_t frame = kAudioSampleRate / 2; frame < kAudioSampleRate; ++frame) {
    loudest = std::max(loudest, std::abs(static_cast<int>(synthetic_system_sample(frame))));
  }
  CHECK(loudest > 8'000 && loudest <= 8'192);
  CHECK(synthetic_system_sample(kAudioSampleRate + 30'000) == synthetic_system_sample(30'000));
}

TEST(audio_frames_are_counted_from_the_epoch_rounding_down) {
  CHECK(audio_frame_at(kEpoch, kEpoch) == 0);
  CHECK(audio_frame_at(kEpoch + 100'000, kEpoch) == 480);  // 10 ms
  CHECK(audio_frame_at(kEpoch + 1, kEpoch) == 0);
  CHECK(audio_frame_at(kEpoch - 1, kEpoch) == -1);
}

TEST(mixer_places_a_packet_at_its_capture_time_with_silence_around_it) {
  AudioMixer mixer(1, kEpoch);
  const auto packet = constant(480, 100);
  mixer.push(0, packet.data(), 480, at_frame(480), false);
  std::vector<std::int16_t> out;
  mixer.mix_until(1'440, out);
  CHECK(out.size() == 1'440 * kAudioChannels);
  CHECK(left(out, 0) == 0 && left(out, 479) == 0);
  CHECK(left(out, 480) == 100 && left(out, 959) == 100);
  CHECK(left(out, 960) == 0 && left(out, 1'439) == 0);
  CHECK(mixer.written_frames() == 1'440);
}

TEST(mixer_follows_on_through_jitter_and_reanchors_after_a_gap) {
  AudioMixer mixer(1, kEpoch);
  const auto packet = constant(480, 7);
  mixer.push(0, packet.data(), 480, at_frame(0), false);
  // 4 ms late by its timestamp: still placed straight after the first packet.
  mixer.push(0, packet.data(), 480, at_frame(480 + 192), false);
  CHECK(mixer.reanchors() == 0);
  // A second later: a gap, which stays silent.
  mixer.push(0, packet.data(), 480, at_frame(48'000), false);
  CHECK(mixer.reanchors() == 1);
  std::vector<std::int16_t> out;
  mixer.mix_until(48'480, out);
  CHECK(left(out, 0) == 7 && left(out, 959) == 7);
  CHECK(left(out, 960) == 0 && left(out, 47'999) == 0);
  CHECK(left(out, 48'000) == 7 && left(out, 48'479) == 7);
}

TEST(mixer_reanchors_on_a_discontinuity_even_when_close) {
  AudioMixer mixer(1, kEpoch);
  const auto packet = constant(480, 3);
  mixer.push(0, packet.data(), 480, at_frame(0), false);
  mixer.push(0, packet.data(), 480, at_frame(580), true);
  CHECK(mixer.reanchors() == 1);
  std::vector<std::int16_t> out;
  mixer.mix_until(1'060, out);
  CHECK(left(out, 479) == 3 && left(out, 480) == 0 && left(out, 579) == 0);
  CHECK(left(out, 580) == 3 && left(out, 1'059) == 3);
}

TEST(mixer_sums_its_sources_and_clips_to_16_bits) {
  AudioMixer mixer(2, kEpoch);
  const auto loud = constant(480, 30'000);
  const auto quiet = constant(480, 1'000);
  const auto low = constant(480, -30'000);
  mixer.push(0, loud.data(), 480, at_frame(0), false);
  mixer.push(1, quiet.data(), 480, at_frame(0), false);
  mixer.push(0, loud.data(), 480, at_frame(480), false);
  mixer.push(1, loud.data(), 480, at_frame(480), false);
  mixer.push(0, low.data(), 480, at_frame(960), false);
  mixer.push(1, low.data(), 480, at_frame(960), false);
  std::vector<std::int16_t> out;
  mixer.mix_until(1'440, out);
  CHECK(left(out, 0) == 31'000);
  CHECK(left(out, 480) == 32'767);
  CHECK(left(out, 960) == -32'768);
}

TEST(mixer_drops_late_frames_and_skips_audio_before_the_epoch) {
  AudioMixer mixer(1, kEpoch);
  std::vector<std::int16_t> out;
  mixer.mix_until(960, out);
  const auto packet = constant(960, 5);
  // Frames 480-959 of the session are already written; 960-1439 still land.
  mixer.push(0, packet.data(), 960, at_frame(480), false);
  CHECK(mixer.dropped_frames() == 480);
  out.clear();
  mixer.mix_until(1'440, out);
  CHECK(left(out, 0) == 5 && left(out, 479) == 5);

  AudioMixer fresh(1, kEpoch);
  const auto early = constant(480, 9);
  // Starts 5 ms before the epoch: its first 240 frames are not part of the recording.
  fresh.push(0, early.data(), 480, kEpoch - 50'000, false);
  CHECK(fresh.dropped_frames() == 0);
  out.clear();
  fresh.mix_until(480, out);
  CHECK(left(out, 0) == 9 && left(out, 239) == 9 && left(out, 240) == 0);
}

TEST(mixer_refuses_frames_impossibly_far_ahead) {
  AudioMixer mixer(1, kEpoch);
  const auto packet = constant(480, 1);
  mixer.push(0, packet.data(), 480, at_frame(AudioMixer::kMaxAheadFrames + 1'000), false);
  CHECK(mixer.dropped_frames() == 480);
}
