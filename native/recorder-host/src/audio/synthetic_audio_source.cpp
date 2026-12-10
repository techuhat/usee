#include "pch.h"

#include "audio/synthetic_audio_source.h"

#include <cmath>

#include "session/media_clock.h"

namespace usee::recorder_host {

namespace {

// A whole number of cycles a second, so the signal repeats every second
// exactly and the phase stays precise however long the recording runs.
std::int16_t tone(std::int64_t frame, double hertz, bool first_half) noexcept {
  const std::int64_t within_second = frame % kAudioSampleRate;
  if ((within_second < kAudioSampleRate / 2) != first_half) {
    return 0;
  }
  constexpr double kTwoPi = 6.283185307179586;
  const double phase = kTwoPi * hertz * static_cast<double>(within_second) / kAudioSampleRate;
  return static_cast<std::int16_t>(8192.0 * std::sin(phase));  // -12 dBFS
}

}  // namespace

std::int16_t synthetic_audio_sample(std::int64_t frame) noexcept { return tone(frame, 440.0, true); }

std::int16_t synthetic_system_sample(std::int64_t frame) noexcept {
  return tone(frame, 880.0, false);
}

SyntheticAudioSource::SyntheticAudioSource(AudioPacketCallback on_packet, SyntheticTone tone)
    : on_packet_(std::move(on_packet)), tone_(tone) {}

SyntheticAudioSource::~SyntheticAudioSource() { stop(); }

void SyntheticAudioSource::start() {
  running_ = true;
  thread_ = std::thread([this] { run(); });
}

void SyntheticAudioSource::stop() noexcept {
  running_ = false;
  if (thread_.joinable()) {
    thread_.join();
  }
}

void SyntheticAudioSource::run() {
  constexpr std::uint32_t kPacketFrames = kAudioSampleRate / 100;
  std::vector<std::int16_t> packet(static_cast<size_t>(kPacketFrames) * kAudioChannels);
  const auto sample =
      tone_ == SyntheticTone::system ? synthetic_system_sample : synthetic_audio_sample;
  const std::int64_t origin = qpc_now_hns();
  std::int64_t position = 0;

  while (running_) {
    // Like a capture device, deliver each packet once its last frame is due.
    const std::int64_t due = origin + audio_frames_to_hns(position + kPacketFrames, kAudioSampleRate);
    const std::int64_t wait = due - qpc_now_hns();
    if (wait > 0) {
      std::this_thread::sleep_for(std::chrono::microseconds(wait / 10));
    }
    for (std::uint32_t frame = 0; frame < kPacketFrames; ++frame) {
      const std::int16_t value = sample(position + frame);
      for (unsigned channel = 0; channel < kAudioChannels; ++channel) {
        packet[static_cast<size_t>(frame) * kAudioChannels + channel] = value;
      }
    }
    on_packet_(packet.data(), kPacketFrames,
               origin + audio_frames_to_hns(position, kAudioSampleRate), false);
    position += kPacketFrames;
  }
}

}  // namespace usee::recorder_host
