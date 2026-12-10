#pragma once

#include <atomic>
#include <string_view>
#include <thread>

#include "audio/audio_source.h"

namespace usee::recorder_host {

// Which test signal a synthetic source plays: the microphone's 440 Hz in the
// first half of every second, or the system's 880 Hz in the second half
// (ADR-013), so a recording of both tells them apart.
enum class SyntheticTone { microphone, system };

// A test signal in place of a microphone or of what the computer plays, in
// 10 ms packets on the QPC clock as WASAPI delivers them. Automated tests
// record it instead of a real device (docs/testing.md).
class SyntheticAudioSource final : public AudioSource {
 public:
  static constexpr std::string_view kInputId = "synthetic-audio";

  explicit SyntheticAudioSource(AudioPacketCallback on_packet,
                                SyntheticTone tone = SyntheticTone::microphone);
  ~SyntheticAudioSource() override;

  void start() override;
  void stop() noexcept override;

 private:
  void run();

  AudioPacketCallback on_packet_;
  SyntheticTone tone_;
  std::atomic<bool> running_{false};
  std::thread thread_;
};

// The microphone signal's value at `frame` frames after the source started;
// both channels carry it. Exposed for tests.
std::int16_t synthetic_audio_sample(std::int64_t frame) noexcept;

// The system signal's value at `frame` frames after the source started.
std::int16_t synthetic_system_sample(std::int64_t frame) noexcept;

}  // namespace usee::recorder_host
