#pragma once

#include <atomic>
#include <deque>
#include <filesystem>
#include <functional>
#include <future>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <thread>

#include "capture/d3d_context.h"
#include "capture/frame_source.h"
#include "capture/standing_picture.h"
#include "encode/picture_converter.h"
#include "encode/sample_pool.h"
#include "encode/video_segment_writer.h"
#include "session/media_clock.h"
#include "session/pause_clock.h"
#include "session/picture_schedule.h"
#include "session/segment_info.h"
#include "session/task_queue.h"
#include "util/host_error.h"

namespace usee::recorder_host {

struct VideoCounts {
  // Pictures of the source, whether or not they changed what is recorded.
  std::uint64_t captured = 0;
  std::uint64_t encoded = 0;
  // Pictures the recording had room for and was too late to take.
  std::uint64_t dropped = 0;
};

// The picture half of a recording. It is given each picture of the source as
// it comes, and writes those its schedule takes into segments, each from the
// moment it was shown until the next one was (ADR-017). Its thread converts
// and encodes; the worker opens and finishes files, so neither the capture nor
// the encoder waits on a disk.
class VideoRecorder {
 public:
  struct Options {
    std::filesystem::path directory;
    FrameRegion kept;  // the rectangle of the source that is recorded
    FrameSize size;
    std::int64_t fps_numerator = 60;
    std::int64_t fps_denominator = 1;
    std::int64_t segment_hns = 10 * kHnsPerSecond;
  };
  struct Events {
    // A segment's file is finished. On the worker's thread.
    std::function<void(const SegmentInfo& segment)> on_segment;
    // The recording ended early. On the recorder's thread, as is the next.
    std::function<void(const HostError& error)> on_failed;
    // Every half second, whether or not anything on the screen changes.
    std::function<void()> on_progress;
  };

  // Opens the first segment, so a computer that cannot encode says so before
  // the recording starts. Throws HostError. `clock` and `worker` must live
  // until join() has returned.
  VideoRecorder(Options options, const D3DContext& d3d, const PauseClock& clock, TaskQueue& worker,
                Events events);
  ~VideoRecorder();

  VideoRecorder(const VideoRecorder&) = delete;
  VideoRecorder& operator=(const VideoRecorder&) = delete;

  const EncoderInfo& encoder() const noexcept { return encoder_; }

  // The recording's time zero is `epoch_hns` on the QPC timeline.
  void start(std::int64_t epoch_hns);
  // A new picture of the source. Any thread.
  void add(const CapturedPicture& picture);
  // A pause has ended.
  void wake() noexcept { SetEvent(wake_.get()); }
  // The recording ends at `end_hns`, on its own clock; only the first call
  // counts. Returns at once.
  void end(std::int64_t end_hns) noexcept;
  // After end(): waits until every picture is written. The worker then still
  // has files to finish.
  void join() noexcept;

  // What the source shows now, all of what is kept of it, for a screenshot.
  std::optional<CapturedPicture> newest() const;
  VideoCounts counts() const;

 private:
  static constexpr std::int64_t kRunning = std::numeric_limits<std::int64_t>::max();

  // The picture that is shown now: written once it is known until when.
  struct Shown {
    SamplePool::Lease lease;
    std::int64_t time_hns = 0;
    bool keyframe = false;
  };
  struct Segment {
    std::shared_ptr<VideoSegmentWriter> writer;
    int ordinal = 0;
    std::int64_t number = 0;  // the schedule's, which skips those without a picture
    std::int64_t start_hns = 0;
    std::int64_t end_hns = 0;
    std::int64_t frames = 0;
  };

  void run();
  void record();
  bool take(std::int64_t now_hns);
  bool take_standing(std::int64_t now_hns, std::optional<std::int64_t> next_hns);
  std::optional<CapturedPicture> next_arrival() const;
  void take_over(const CapturedPicture& arrival);
  std::int64_t recording_time(const CapturedPicture& picture) const {
    return clock_.unpaused(picture.time_hns) - epoch_hns_;
  }
  void write_shown(std::int64_t until_hns);

  void begin_segment(std::int64_t number, std::int64_t start_hns);
  void close_segment();
  void finish(const Segment& segment);

  std::shared_ptr<VideoSegmentWriter> open_writer(int ordinal);
  void prepare_writer();
  std::shared_ptr<VideoSegmentWriter> prepared_writer() noexcept;

  Options options_;
  VideoFormat format_;
  D3DContext d3d_;
  const PauseClock& clock_;
  TaskQueue& worker_;
  Events events_;
  EncoderInfo encoder_;
  std::int64_t epoch_hns_ = 0;
  // Turns to the software encoder for good once the hardware one has failed.
  std::atomic<VideoInputMode> mode_;

  mutable std::mutex mutex_;
  // In the order they came; the recorder's thread takes them from the front.
  std::deque<CapturedPicture> arrivals_;
  std::uint64_t captured_ = 0;
  std::optional<CapturedPicture> newest_;

  // Set for a new picture, the end of a pause and the end of the recording.
  winrt::handle wake_;
  std::atomic<std::int64_t> end_hns_{kRunning};
  std::atomic<std::uint64_t> encoded_{0};
  std::atomic<std::uint64_t> dropped_{0};

  // The recorder's thread only, once it runs.
  PictureSchedule schedule_;
  StandingPicture standing_;
  PictureConverter converter_;
  winrt::com_ptr<SamplePool> pool_;
  bool begun_ = false;         // a picture has been taken
  bool fresh_ = false;         // the one that stands has not
  std::uint64_t missed_ = 0;   // nor have this many before it
  std::optional<Shown> shown_;
  std::optional<Segment> segment_;
  // The next segment's file, opened ahead on the worker.
  int next_ordinal_ = 0;
  std::future<std::shared_ptr<VideoSegmentWriter>> prepared_;

  std::thread thread_;
};

}  // namespace usee::recorder_host
