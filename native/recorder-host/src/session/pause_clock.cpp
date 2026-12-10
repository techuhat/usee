#include "pch.h"

#include "session/pause_clock.h"

#include <limits>

#include "audio/audio_source.h"
#include "session/media_clock.h"

namespace usee::recorder_host {

namespace {

constexpr std::int64_t kRunning = std::numeric_limits<std::int64_t>::max();

}  // namespace

bool PauseClock::pause(std::int64_t qpc_hns) {
  std::lock_guard lock(mutex_);
  if (!pauses_.empty() && pauses_.back().to == kRunning) {
    return false;
  }
  // Never before the last Resume, so the pauses stay in order.
  const std::int64_t from = pauses_.empty() ? qpc_hns : std::max(qpc_hns, pauses_.back().to);
  pauses_.push_back({from, kRunning});
  return true;
}

bool PauseClock::resume(std::int64_t qpc_hns) {
  std::lock_guard lock(mutex_);
  if (pauses_.empty() || pauses_.back().to != kRunning) {
    return false;
  }
  pauses_.back().to = std::max(qpc_hns, pauses_.back().from);
  return true;
}

bool PauseClock::paused() const {
  std::lock_guard lock(mutex_);
  return !pauses_.empty() && pauses_.back().to == kRunning;
}

std::int64_t PauseClock::unpaused_locked(std::int64_t qpc_hns) const {
  std::int64_t paused = 0;
  for (const Pause& pause : pauses_) {
    if (qpc_hns < pause.from) {
      break;
    }
    if (qpc_hns < pause.to) {
      return pause.from - paused;
    }
    paused += pause.to - pause.from;
  }
  return qpc_hns - paused;
}

std::int64_t PauseClock::unpaused(std::int64_t qpc_hns) const {
  std::lock_guard lock(mutex_);
  return unpaused_locked(qpc_hns);
}

std::optional<std::int64_t> PauseClock::recorded(std::int64_t qpc_hns) const {
  std::lock_guard lock(mutex_);
  for (const Pause& pause : pauses_) {
    if (qpc_hns >= pause.from && qpc_hns < pause.to) {
      return std::nullopt;
    }
  }
  return unpaused_locked(qpc_hns);
}

std::optional<std::int64_t> PauseClock::when(std::int64_t unpaused_hns) const {
  std::lock_guard lock(mutex_);
  std::int64_t paused = 0;
  for (const Pause& pause : pauses_) {
    if (pause.to == kRunning) {
      return std::nullopt;
    }
    paused += pause.to - pause.from;
  }
  return unpaused_hns + paused;
}

PauseClock::KeptAudio PauseClock::keep_audio(std::int64_t qpc_hns, std::uint32_t frames) const {
  // The first frame of the packet captured at or after `time`.
  const auto first_frame_from = [qpc_hns](std::int64_t time) -> std::int64_t {
    const std::int64_t after = time - qpc_hns;
    return after <= 0 ? 0 : (after * kAudioSampleRate + kHnsPerSecond - 1) / kHnsPerSecond;
  };
  std::lock_guard lock(mutex_);
  std::int64_t first = 0;
  std::int64_t end = frames;
  for (const Pause& pause : pauses_) {
    const std::int64_t to = pause.to == kRunning ? end : first_frame_from(pause.to);
    if (to <= first) {
      continue;  // over before the kept frames begin
    }
    const std::int64_t from = first_frame_from(pause.from);
    if (from > first) {
      end = std::min(end, from);  // begins among them: keep the frames before it
      break;
    }
    first = std::min(to, end);  // they begin inside it: skip to its end
  }
  KeptAudio kept;
  if (first < end) {
    kept.skip = static_cast<std::uint32_t>(first);
    kept.count = static_cast<std::uint32_t>(end - first);
    kept.unpaused_hns = unpaused_locked(qpc_hns + audio_frames_to_hns(first, kAudioSampleRate));
  }
  return kept;
}

}  // namespace usee::recorder_host
