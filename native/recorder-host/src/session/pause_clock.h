#pragma once

#include <cstdint>
#include <mutex>
#include <optional>
#include <vector>

namespace usee::recorder_host {

// The stretches of the QPC timeline in which a recording stood paused, from
// each Pause to its Resume (protocol 1.5). Every timestamp the session writes
// has the pauses before it taken out, so what is recorded after a Resume
// follows straight on from what was recorded before the Pause: picture, audio
// and pointer alike. Thread-safe.
class PauseClock {
 public:
  // Starts a pause at `qpc_hns`; false while one is running.
  bool pause(std::int64_t qpc_hns);
  // Ends the running pause at `qpc_hns`; false when none is running.
  bool resume(std::int64_t qpc_hns);
  bool paused() const;

  // `qpc_hns` with the pauses before it taken out; inside a pause, the moment
  // that pause began, so the session's time stands still while it lasts.
  std::int64_t unpaused(std::int64_t qpc_hns) const;
  // As unpaused(), or nullopt for a moment inside a pause, which is not recorded.
  std::optional<std::int64_t> recorded(std::int64_t qpc_hns) const;
  // When unpaused time `unpaused_hns`, later than every pause so far, comes on
  // the QPC timeline; nullopt while paused, as it comes only after the Resume.
  std::optional<std::int64_t> when(std::int64_t unpaused_hns) const;

  // Of a packet of `frames` 48 kHz audio frames, the first captured at
  // `qpc_hns`, the run not captured while paused: `skip` frames from the
  // packet's start, then `count` frames, the first at unpaused time `unpaused_hns`.
  struct KeptAudio {
    std::uint32_t skip = 0;
    std::uint32_t count = 0;
    std::int64_t unpaused_hns = 0;
  };
  KeptAudio keep_audio(std::int64_t qpc_hns, std::uint32_t frames) const;

 private:
  struct Pause {
    std::int64_t from;
    // kRunning until the Resume.
    std::int64_t to;
  };

  std::int64_t unpaused_locked(std::int64_t qpc_hns) const;

  mutable std::mutex mutex_;
  std::vector<Pause> pauses_;
};

}  // namespace usee::recorder_host
