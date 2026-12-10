#pragma once

#include <cstdint>
#include <deque>
#include <mutex>
#include <vector>

#include "audio/audio_source.h"

namespace usee::recorder_host {

// Mixes several 48 kHz stereo 16-bit sources into one stream on the session
// clock (ADR-013). A packet lands at the frame its capture time names, unless it
// starts within kFollowFrames of where the same source's previous packet ended:
// then it follows that packet directly, so timing jitter never makes a click.
// Further off (a gap, or two device clocks drifting apart) the source
// re-anchors. Frames are written in order by one caller; a source that sent
// nothing for a span is silent there, and samples that arrive after their
// frame was written are dropped and counted.
class AudioMixer {
 public:
  // 20 ms: jitter below this follows on; more re-anchors.
  static constexpr std::int64_t kFollowFrames = kAudioSampleRate / 50;
  // 10 s: samples further ahead of the written frames are dropped.
  static constexpr std::int64_t kMaxAheadFrames = 10 * kAudioSampleRate;

  AudioMixer(std::size_t sources, std::int64_t epoch_hns);

  // Any thread. `qpc_hns` is the capture time of the packet's first frame;
  // `discontinuity` re-anchors the source whatever the gap.
  void push(std::size_t source, const std::int16_t* samples, std::uint32_t frames,
            std::int64_t qpc_hns, bool discontinuity);

  // One thread. Appends to `out`, interleaved, every frame before `end_frame`
  // not yet written, clipped to 16 bits; silence where no source sent anything.
  void mix_until(std::int64_t end_frame, std::vector<std::int16_t>& out);

  // The next frame mix_until writes.
  std::int64_t written_frames() const;
  // Packets placed at their capture time after a source's first.
  std::uint64_t reanchors() const;
  // Frames that came after their place was written, or impossibly far ahead.
  std::uint64_t dropped_frames() const;

 private:
  struct Source {
    std::int64_t next_frame = -1;
  };

  mutable std::mutex mutex_;
  std::int64_t epoch_hns_;
  std::vector<Source> sources_;
  std::int64_t written_ = 0;
  // Interleaved sums of the frames from `written_` on.
  std::deque<std::int32_t> pending_;
  std::uint64_t reanchors_ = 0;
  std::uint64_t dropped_frames_ = 0;
};

// The frame of the session's audio at QPC time `qpc_hns`, rounded down; negative
// before the epoch.
std::int64_t audio_frame_at(std::int64_t qpc_hns, std::int64_t epoch_hns) noexcept;

}  // namespace usee::recorder_host
