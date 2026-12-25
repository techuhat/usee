#pragma once

#include <atomic>
#include <filesystem>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include "audio/audio_mixer.h"
#include "audio/audio_source.h"
#include "capture/d3d_context.h"
#include "capture/displays.h"
#include "capture/frame_source.h"
#include "encode/aac_encoder.h"
#include "encode/audio_segment_writer.h"
#include "input/pointer_events.h"
#include "input/pointer_stream_writer.h"
#include "session/journal.h"
#include "session/pause_clock.h"
#include "session/segment_info.h"
#include "session/task_queue.h"
#include "session/video_recorder.h"
#include "util/host_error.h"

namespace usee::recorder_host {

struct SessionMetrics {
  std::int64_t elapsed_us = 0;
  std::uint64_t frames_captured = 0;
  std::uint64_t frames_encoded = 0;
  std::uint64_t frames_dropped = 0;
  std::uint64_t audio_frames = 0;
  std::uint64_t audio_discontinuities = 0;
};

// Called from capture, recorder, audio and worker threads; implementations must
// be thread-safe and quick.
class SessionObserver {
 public:
  virtual ~SessionObserver() = default;
  virtual void on_segment_closed(const std::string& session_id, const SegmentInfo& segment) = 0;
  virtual void on_metrics(const std::string& session_id, const SessionMetrics& metrics) = 0;
  virtual void on_stream_failed(const std::string& session_id, StreamKind stream,
                                const HostError& error) = 0;
  virtual void on_session_failed(const std::string& session_id, const HostError& error) = 0;
};

struct SessionOptions {
  std::string session_id;
  std::string display_id;
  std::filesystem::path directory;
  // The display to record, or all there are, as one picture (ADR-021).
  std::vector<DisplayInfo> displays;
  // The synthetic pattern on `displays` instead of what they show (tests only);
  // a synthetic window counts as one of its size.
  bool synthetic_source = false;
  // A window instead of a display (ADR-009); `window_id` names it in the journal.
  HWND window = nullptr;
  std::string window_id;
  // A region of the display, in its pixels, instead of all of it (ADR-009).
  std::optional<FrameRegion> region;
  bool include_cursor = true;
  std::int64_t fps_numerator = 60;
  std::int64_t fps_denominator = 1;
  std::optional<std::wstring> audio_endpoint;
  // The synthetic test tone instead of a microphone (tests only).
  bool synthetic_audio = false;
  // What the default playback device plays, mixed with any microphone (ADR-013).
  bool system_audio = false;
  // The synthetic system tone instead of the playback device (tests only).
  bool synthetic_system_audio = false;
  // Records pointer position, clicks and cursor shape into pointer.ndjson.
  bool track_pointer = false;
  // usee's own process: clicks on its windows, such as the recording bar,
  // control the recording and are left out of the pointer stream.
  DWORD own_process = 0;
  std::int64_t segment_duration_ms = 10'000;
};

struct SessionStartInfo {
  FrameSize size;
  EncoderInfo encoder;
  bool audio = false;
};

// A screenshot written to the session directory (protocol 1.5).
struct ScreenshotInfo {
  std::string file_name;
  FrameSize size;
};

struct SessionSummary {
  std::int64_t duration_us = 0;
  std::vector<SegmentInfo> segments;
  std::uint64_t frames_captured = 0;
  std::uint64_t frames_encoded = 0;
  std::uint64_t frames_dropped = 0;
  std::uint64_t audio_discontinuities = 0;
  bool audio_failed = false;
  // System audio was lost while recording; the rest of the track went on.
  bool system_audio_failed = false;
  std::optional<HostError> failure;
};

// One recording: the source's pictures in 10-second (default) segments, plus
// optional audio from one continuous AAC encoder, cut into segments of the same
// length, and the pointer, all on one QPC session clock. Segments are
// finalized, hashed and journaled on a worker thread so the real-time threads
// never wait on disk.
class RecordingSession {
 public:
  RecordingSession(SessionOptions options, const D3DContext& d3d, SessionObserver& observer);
  ~RecordingSession();

  RecordingSession(const RecordingSession&) = delete;
  RecordingSession& operator=(const RecordingSession&) = delete;

  // Creates the session directory and journal, opens the source, encoder and
  // microphone, then starts recording. Throws HostError and cleans up.
  SessionStartInfo start();

  // Drains and finalizes everything. Idempotent.
  SessionSummary stop();

  // Holds the recording until resume(): nothing captured meanwhile is written,
  // and what follows continues from the moment of the pause (protocol 1.5).
  // Each returns the session's time then, in microseconds, and does nothing
  // when the session already is that way.
  std::int64_t pause();
  std::int64_t resume();

  // Writes the newest frame, as the recording has it, to a PNG in the session
  // directory. Throws HostError.
  ScreenshotInfo take_screenshot();

  const std::string& id() const noexcept { return options_.session_id; }

 private:
  struct AudioSegmentState {
    std::shared_ptr<AudioSegmentWriter> writer;
    int ordinal = 0;
    std::int64_t segment = -1;
    std::int64_t origin_frame = 0;
    std::int64_t frames = 0;
  };

  std::filesystem::path segment_path(StreamKind stream, int ordinal) const;
  void cleanup_failed_start() noexcept;

  void on_audio_packet(const std::int16_t* samples, std::uint32_t frames, std::int64_t qpc_hns,
                       bool discontinuity);
  void write_audio(const std::int16_t* samples, std::uint32_t frames);
  void write_silence(std::int64_t frames);
  void write_aac_frame(IMFSample* frame, std::int64_t index);
  void begin_audio_segment(std::int64_t segment, std::int64_t origin_frame);
  void close_audio_segment();
  void finalize_audio_segment(const AudioSegmentState& state);
  void fail_audio(const HostError& error) noexcept;

  // With system audio every source goes through the mixer (ADR-013).
  void mixer_loop();
  void mix_to(std::int64_t end_frame);
  void stop_mixer() noexcept;
  void lose_microphone(const HostError& error) noexcept;
  void lose_system_audio(const HostError& error) noexcept;

  // The session's time now, without its pauses.
  std::int64_t elapsed_hns() const;
  std::int64_t elapsed_us() const { return hns_to_us(elapsed_hns()); }
  void record_segment(const SegmentInfo& segment);
  void fail(const HostError& error) noexcept;
  void report_metrics();

  SessionOptions options_;
  D3DContext d3d_;
  SessionObserver& observer_;

  std::unique_ptr<Journal> journal_;
  std::unique_ptr<FrameSource> source_;
  // The rectangle of the source that is recorded.
  FrameRegion kept_;
  std::unique_ptr<AudioSource> audio_source_;
  std::unique_ptr<AudioSource> system_source_;
  std::unique_ptr<AudioMixer> mixer_;
  std::unique_ptr<PointerStreamWriter> pointer_writer_;
  std::unique_ptr<PointerSource> pointer_source_;

  std::int64_t epoch_hns_ = 0;
  // Every timestamp written has the pauses before it taken out.
  PauseClock pause_clock_;
  // The microphone's next packet after a pause lines up with the session clock again.
  std::atomic<bool> audio_resumed_{false};

  // Audio thread only, which is the mixer thread when there is a mixer (and
  // stop(), after that thread has joined).
  std::unique_ptr<AacEncoder> aac_;
  AudioSegmentState audio_;
  int next_audio_ordinal_ = 0;
  std::int64_t audio_position_ = -1;
  std::vector<std::int16_t> mixed_;

  winrt::handle mixer_stop_;
  std::thread mixer_thread_;

  std::atomic<std::uint64_t> audio_frames_{0};
  std::atomic<std::uint64_t> audio_discontinuities_{0};
  std::atomic<bool> audio_failed_{false};
  std::atomic<bool> microphone_lost_{false};
  std::atomic<bool> system_audio_failed_{false};
  // The session frame where Stop was asked for: no audio is written after it,
  // so the audio ends with the video however long stopping takes.
  std::atomic<std::int64_t> audio_end_frame_{std::numeric_limits<std::int64_t>::max()};

  std::mutex state_mutex_;
  std::vector<SegmentInfo> segments_;
  std::optional<HostError> failure_;
  // Set once, under the mutex: a source may be lost while it is being opened.
  std::unique_ptr<VideoRecorder> video_;

  bool started_ = false;
  bool stopped_ = false;
  // The request thread only.
  int next_screenshot_ = 0;
  SessionSummary summary_;

  // Declared last so it is destroyed first: queued tasks may still use the
  // members above.
  TaskQueue worker_;
};

}  // namespace usee::recorder_host
