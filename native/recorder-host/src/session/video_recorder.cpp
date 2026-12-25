#include "pch.h"

#include "session/video_recorder.h"

#include "util/log.h"
#include "util/recording_thread.h"
#include "util/sha256.h"
#include "util/utf.h"

namespace usee::recorder_host {

namespace {

// How often a recording that changes has a picture that needs no other to be
// drawn: where the editor's filmstrip and a jump to any moment start from.
constexpr std::int64_t kKeyframeHns = 2 * kHnsPerSecond;
constexpr std::int64_t kProgressHns = kHnsPerSecond / 2;
// How soon to look again at a picture that could not be taken at once.
constexpr DWORD kRetryMs = 10;

VideoFormat format_of(const VideoRecorder::Options& options) {
  VideoFormat format{options.size, options.fps_numerator, options.fps_denominator};
  // The schedule asks for each keyframe. This is for an encoder that cannot be
  // asked: twice as far apart, so that no other sees both.
  format.gop_frames = static_cast<unsigned>(std::max<std::int64_t>(
      1, 2 * kKeyframeHns * options.fps_numerator / options.fps_denominator / kHnsPerSecond));
  return format;
}

PictureSchedule::Lengths lengths_of(const VideoRecorder::Options& options) {
  return {frame_time_hns(1, options.fps_numerator, options.fps_denominator), kKeyframeHns,
          options.segment_hns};
}

// Encoders at times keep every picture they were given for a sixth of a second.
std::size_t pool_size(const VideoRecorder::Options& options) {
  return static_cast<std::size_t>(
      std::max<std::int64_t>(6, options.fps_numerator / options.fps_denominator / 6));
}

// Removes the file of a writer that is not needed after all.
void discard(std::shared_ptr<VideoSegmentWriter> writer) noexcept {
  if (writer) {
    const auto path = writer->path();
    writer.reset();
    std::error_code ignored;
    std::filesystem::remove(path, ignored);
  }
}

}  // namespace

VideoRecorder::VideoRecorder(Options options, const D3DContext& d3d, const PauseClock& clock,
                             TaskQueue& worker, Events events)
    : options_(std::move(options)),
      format_(format_of(options_)),
      d3d_(d3d),
      clock_(clock),
      worker_(worker),
      events_(std::move(events)),
      // A hardware encoder crashes on the textures of a software adapter.
      mode_(d3d.is_software_adapter ? VideoInputMode::cpu_software : VideoInputMode::gpu),
      schedule_(lengths_of(options_)),
      standing_(d3d, options_.kept),
      converter_(d3d, options_.kept, options_.size),
      pool_(winrt::make_self<SamplePool>(d3d.device.get(), options_.size, pool_size(options_))) {
  wake_.attach(CreateEventW(nullptr, FALSE, FALSE, nullptr));
  if (!wake_) {
    check_hr(HRESULT_FROM_WIN32(GetLastError()), ErrorCategory::native, "native.event-failed");
  }
  auto first = open_writer(next_ordinal_);
  encoder_ = first->encoder();
  std::promise<std::shared_ptr<VideoSegmentWriter>> opened;
  opened.set_value(std::move(first));
  prepared_ = opened.get_future();
}

VideoRecorder::~VideoRecorder() {
  end(0);
  join();
}

void VideoRecorder::start(std::int64_t epoch_hns) {
  epoch_hns_ = epoch_hns;
  thread_ = std::thread([this] { run(); });
}

void VideoRecorder::add(const CapturedPicture& picture) {
  {
    std::lock_guard lock(mutex_);
    arrivals_.push_back(picture);
    ++captured_;
  }
  wake();
}

void VideoRecorder::end(std::int64_t end_hns) noexcept {
  std::int64_t running = kRunning;
  end_hns_.compare_exchange_strong(running, end_hns);
  wake();
}

void VideoRecorder::join() noexcept {
  if (thread_.joinable()) {
    thread_.join();
  }
  discard(prepared_writer());
}

std::optional<CapturedPicture> VideoRecorder::newest() const {
  std::lock_guard lock(mutex_);
  return newest_;
}

VideoCounts VideoRecorder::counts() const {
  std::lock_guard lock(mutex_);
  return {captured_, encoded_, dropped_};
}

// --- The recorder's thread ---------------------------------------------------

void VideoRecorder::run() {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  const RecordingThread before_others(L"Capture");
  // Nobody may touch the mouse during a lecture, and a display that turns off
  // shows nothing to record.
  SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED);
  try {
    record();
  } catch (const HostError& error) {
    events_.on_failed(error);
  } catch (const winrt::hresult_error& error) {
    events_.on_failed(HostError(ErrorCategory::encoding, "encoding.write-failed", false,
                                format_hresult(error.code())));
  } catch (...) {
    events_.on_failed(HostError(ErrorCategory::native, "native.unexpected", false));
  }
  shown_.reset();
  close_segment();
  SetThreadExecutionState(ES_CONTINUOUS);
  CoUninitialize();
}

void VideoRecorder::record() {
  std::int64_t progress_due = epoch_hns_ + kProgressHns;
  while (end_hns_ == kRunning) {
    const std::int64_t now = qpc_now_hns();
    const std::int64_t now_hns = clock_.unpaused(now) - epoch_hns_;
    const bool settled = take(now_hns);
    // Halfway through: opening an encoder holds up the first picture of another.
    if (segment_ && !prepared_.valid() &&
        now_hns >= segment_->number * options_.segment_hns + options_.segment_hns / 2) {
      prepare_writer();
    }
    if (now >= progress_due) {
      events_.on_progress();
      progress_due = now + kProgressHns;
    }
    const auto until_progress = static_cast<DWORD>((progress_due - now) / 10'000 + 1);
    WaitForSingleObject(wake_.get(), settled ? until_progress : kRetryMs);
  }
  take(end_hns_);
  if (shown_) {
    // Windows hands a picture out some milliseconds before it is shown, so the
    // last one may be of a moment just after the end.
    write_shown(std::max<std::int64_t>(end_hns_, shown_->time_hns + kHnsPerSecond / 1'000));
  }
}

// Takes over the pictures that have arrived, one after the other, and records
// what the schedule wants of each at `now_hns` of the recording. False while
// the last one still waits, for its turn or for a texture.
bool VideoRecorder::take(std::int64_t now_hns) {
  for (;;) {
    const auto arrival = next_arrival();
    const auto arrival_hns = arrival ? std::optional(recording_time(*arrival)) : std::nullopt;
    while (take_standing(now_hns, arrival_hns)) {
    }
    if (!arrival || (begun_ && *arrival_hns >= end_hns_)) {
      return !fresh_ || clock_.paused();
    }
    take_over(*arrival);
  }
}

// Records the picture that stands, if the schedule wants it by `now_hns`, or
// by `next_hns`, when the next one took its place.
bool VideoRecorder::take_standing(std::int64_t now_hns, std::optional<std::int64_t> next_hns) {
  // Asked only now, so that no picture of a running pause is ever taken.
  if (!standing_.picture() || clock_.paused()) {
    return false;
  }
  const std::int64_t shown_hns = recording_time(*standing_.picture());
  // Of several that were shown during one pause, only the last goes on after it.
  if (fresh_ && ((begun_ && shown_hns >= end_hns_) || (next_hns && *next_hns <= shown_hns))) {
    return false;
  }
  const auto shot = schedule_.next(fresh_ ? std::optional(shown_hns) : std::nullopt,
                                   std::min(now_hns, next_hns.value_or(now_hns)));
  if (!shot) {
    return false;
  }
  auto lease = pool_->acquire();
  if (!lease) {
    return false;
  }
  converter_.convert(*standing_.picture(), standing_.take_changes(), *lease->target);
  dropped_ += std::min<std::uint64_t>(missed_, schedule_.room_before(*shot));
  schedule_.record(*shot);
  begun_ = true;
  fresh_ = false;
  missed_ = 0;

  if (shown_) {
    write_shown(shot->time_hns);
  }
  if (!segment_ || segment_->number != shot->segment) {
    begin_segment(shot->segment, shot->time_hns);
  }
  shown_ = Shown{std::move(*lease), shot->time_hns, shot->keyframe};
  return true;
}

std::optional<CapturedPicture> VideoRecorder::next_arrival() const {
  std::lock_guard lock(mutex_);
  return arrivals_.empty() ? std::nullopt : std::optional(arrivals_.front());
}

void VideoRecorder::take_over(const CapturedPicture& arrival) {
  // Nobody misses what was shown during a pause.
  const bool missed = fresh_ && clock_.recorded(standing_.picture()->time_hns);
  if (standing_.update(arrival)) {
    fresh_ = true;
    missed_ += missed ? 1 : 0;
  }
  // The one before it goes back to the source outside the lock.
  std::optional<CapturedPicture> other = standing_.picture();
  std::lock_guard lock(mutex_);
  std::swap(newest_, other);
  arrivals_.pop_front();
}

void VideoRecorder::write_shown(std::int64_t until_hns) {
  const auto write = [&] {
    segment_->writer->write(shown_->lease.sample.get(), shown_->lease.target->texture.get(),
                            shown_->time_hns - segment_->start_hns, until_hns - shown_->time_hns,
                            shown_->keyframe);
  };
  try {
    write();
  } catch (const HostError& error) {
    if (segment_->frames != 0 || segment_->writer->mode() != VideoInputMode::gpu) {
      throw;
    }
    // Some drivers accept the GPU input type but reject the first texture.
    // Retry this segment on the software path and keep using it.
    log_event(LogLevel::warn, "session.encoder.software-fallback", error);
    mode_ = VideoInputMode::cpu_software;
    discard(std::move(segment_->writer));
    segment_->writer = open_writer(segment_->ordinal);
    write();
  }
  shown_.reset();
  segment_->end_hns = until_hns;
  ++segment_->frames;
  ++encoded_;
}

// --- Segments ----------------------------------------------------------------

void VideoRecorder::begin_segment(std::int64_t number, std::int64_t start_hns) {
  close_segment();
  auto writer = prepared_writer();
  if (!writer || writer->mode() != mode_) {
    discard(std::move(writer));
    writer = open_writer(next_ordinal_);
  }
  segment_ = Segment{std::move(writer), next_ordinal_, number, start_hns, start_hns, 0};
  ++next_ordinal_;
}

void VideoRecorder::close_segment() {
  if (segment_) {
    worker_.post([this, segment = std::move(*segment_)] { finish(segment); });
    segment_.reset();
  }
}

// On the worker.
void VideoRecorder::finish(const Segment& segment) {
  try {
    segment.writer->finalize();
    const auto digest = hash_file(segment.writer->path());
    SegmentInfo info;
    info.stream = StreamKind::video;
    info.index = segment.ordinal;
    info.file_name = segment_file_name(StreamKind::video, segment.ordinal);
    // Round both ends, then subtract: start + duration then equals the next
    // segment's start exactly, so segments tile the session clock.
    info.start_us = hns_to_us(segment.start_hns);
    info.duration_us = hns_to_us(segment.end_hns) - info.start_us;
    info.bytes = digest.bytes;
    info.sha256 = digest.sha256_hex;
    info.frames = segment.frames;
    events_.on_segment(info);
  } catch (const HostError& error) {
    log_event(LogLevel::error, "session.segment.finalize-failed", error);
  }
}

std::shared_ptr<VideoSegmentWriter> VideoRecorder::open_writer(int ordinal) {
  const auto path = options_.directory / to_wide(segment_file_name(StreamKind::video, ordinal));
  if (mode_ == VideoInputMode::gpu) {
    try {
      return std::make_shared<VideoSegmentWriter>(path, format_, d3d_, VideoInputMode::gpu);
    } catch (const HostError& error) {
      std::error_code ignored;
      std::filesystem::remove(path, ignored);
      mode_ = VideoInputMode::cpu_software;
      log_event(LogLevel::warn, "session.encoder.software-fallback", error);
    }
  }
  return std::make_shared<VideoSegmentWriter>(path, format_, d3d_, VideoInputMode::cpu_software);
}

void VideoRecorder::prepare_writer() {
  auto open = std::make_shared<std::packaged_task<std::shared_ptr<VideoSegmentWriter>()>>(
      [this, ordinal = next_ordinal_] { return open_writer(ordinal); });
  prepared_ = open->get_future();
  worker_.post([open] { (*open)(); });
}

// The writer opened ahead, once; none if it could not be opened.
std::shared_ptr<VideoSegmentWriter> VideoRecorder::prepared_writer() noexcept {
  try {
    return prepared_.valid() ? prepared_.get() : nullptr;
  } catch (...) {
    return nullptr;
  }
}

}  // namespace usee::recorder_host
