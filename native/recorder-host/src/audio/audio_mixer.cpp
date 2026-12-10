#include "pch.h"

#include "audio/audio_mixer.h"

#include <algorithm>
#include <cstdlib>
#include <limits>

#include "session/media_clock.h"

namespace usee::recorder_host {

std::int64_t audio_frame_at(std::int64_t qpc_hns, std::int64_t epoch_hns) noexcept {
  const std::int64_t scaled = (qpc_hns - epoch_hns) * kAudioSampleRate;
  // Round toward negative infinity, so a time just before the epoch is frame -1.
  return scaled >= 0 ? scaled / kHnsPerSecond : -((-scaled + kHnsPerSecond - 1) / kHnsPerSecond);
}

AudioMixer::AudioMixer(std::size_t sources, std::int64_t epoch_hns)
    : epoch_hns_(epoch_hns), sources_(sources) {}

void AudioMixer::push(std::size_t index, const std::int16_t* samples, std::uint32_t frames,
                      std::int64_t qpc_hns, bool discontinuity) {
  if (frames == 0) {
    return;
  }
  std::lock_guard lock(mutex_);
  Source& source = sources_.at(index);

  const std::int64_t stamped = audio_frame_at(qpc_hns, epoch_hns_);
  std::int64_t position = stamped;
  if (source.next_frame >= 0) {
    if (!discontinuity && std::llabs(stamped - source.next_frame) <= kFollowFrames) {
      position = source.next_frame;
    } else {
      ++reanchors_;
    }
  }
  source.next_frame = position + frames;

  // Frames before the epoch are not part of the recording; frames before
  // `written_` came too late, and frames too far ahead are refused.
  std::int64_t first = std::max<std::int64_t>(0, -position);
  if (position + first < written_) {
    const std::int64_t late = std::min<std::int64_t>(written_ - position, frames) - first;
    dropped_frames_ += static_cast<std::uint64_t>(std::max<std::int64_t>(0, late));
    first = std::min<std::int64_t>(written_ - position, frames);
  }
  const std::int64_t last =
      std::min<std::int64_t>(frames, written_ + kMaxAheadFrames - position);
  if (last < frames) {
    dropped_frames_ += static_cast<std::uint64_t>(frames - std::max(last, first));
  }
  if (last <= first) {
    return;
  }

  const auto needed = static_cast<std::size_t>((position + last - written_) * kAudioChannels);
  if (pending_.size() < needed) {
    pending_.resize(needed, 0);
  }
  for (std::int64_t frame = first; frame < last; ++frame) {
    const auto at = static_cast<std::size_t>((position + frame - written_) * kAudioChannels);
    for (unsigned channel = 0; channel < kAudioChannels; ++channel) {
      pending_[at + channel] += samples[static_cast<std::size_t>(frame) * kAudioChannels + channel];
    }
  }
}

void AudioMixer::mix_until(std::int64_t end_frame, std::vector<std::int16_t>& out) {
  std::lock_guard lock(mutex_);
  if (end_frame <= written_) {
    return;
  }
  const auto samples = static_cast<std::size_t>((end_frame - written_) * kAudioChannels);
  out.reserve(out.size() + samples);
  for (std::size_t sample = 0; sample < samples; ++sample) {
    std::int32_t value = 0;
    if (!pending_.empty()) {
      value = pending_.front();
      pending_.pop_front();
    }
    value = std::clamp<std::int32_t>(value, std::numeric_limits<std::int16_t>::min(),
                                     std::numeric_limits<std::int16_t>::max());
    out.push_back(static_cast<std::int16_t>(value));
  }
  written_ = end_frame;
}

std::int64_t AudioMixer::written_frames() const {
  std::lock_guard lock(mutex_);
  return written_;
}

std::uint64_t AudioMixer::reanchors() const {
  std::lock_guard lock(mutex_);
  return reanchors_;
}

std::uint64_t AudioMixer::dropped_frames() const {
  std::lock_guard lock(mutex_);
  return dropped_frames_;
}

}  // namespace usee::recorder_host
