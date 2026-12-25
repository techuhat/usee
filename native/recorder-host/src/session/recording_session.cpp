#include "pch.h"

#include "session/recording_session.h"

#include "audio/synthetic_audio_source.h"
#include "audio/wasapi_capture.h"
#include "capture/all_displays.h"
#include "capture/display_capture.h"
#include "capture/synthetic_source.h"
#include "encode/output_size.h"
#include "input/display_pointer_tracker.h"
#include "input/synthetic_pointer.h"
#include "media/png_writer.h"
#include "protocol/messages.h"
#include "session/media_clock.h"
#include "util/log.h"
#include "util/sha256.h"
#include "util/utf.h"

namespace usee::recorder_host {

namespace {

constexpr std::int64_t kMaxSilencePadFrames = 5 * kAudioSampleRate;
// The mixer writes this far behind real time, so every source's packets land
// before their frames are written (ADR-013).
constexpr std::int64_t kMixLatencyHns = 1'000'000;  // 100 ms
constexpr DWORD kMixIntervalMs = 10;

json::JsonObject record(std::string_view kind) {
  json::JsonObject object;
  json::set_string(object, L"record", kind);
  return object;
}

json::JsonObject segment_record(const SegmentInfo& segment) {
  auto object = record("segment-closed");
  json::set_string(object, L"stream", to_string(segment.stream));
  json::set_int(object, L"index", segment.index);
  json::set_string(object, L"fileName", segment.file_name);
  json::set_int(object, L"startUs", segment.start_us);
  json::set_int(object, L"durationUs", segment.duration_us);
  json::set_int(object, L"bytes", static_cast<std::int64_t>(segment.bytes));
  json::set_string(object, L"sha256", segment.sha256);
  json::set_int(object, L"frames", segment.frames);
  return object;
}

/** The display's scale factor (1.0 at 96 DPI); 1.0 when Windows cannot say. */
double monitor_scale(HMONITOR monitor) noexcept {
  UINT dpi_x = 0;
  UINT dpi_y = 0;
  return SUCCEEDED(GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &dpi_x, &dpi_y)) && dpi_x > 0
             ? dpi_x / 96.0
             : 1.0;
}

// Copies what `picture` covers of `region` into the corner of `target`.
void copy_region(ID3D11DeviceContext* context, const CapturedPicture& picture,
                 const FrameRegion& region, ID3D11Texture2D* target) {
  D3D11_TEXTURE2D_DESC description{};
  picture.texture->GetDesc(&description);
  const UINT right = std::min({region.x + region.width, picture.content.width, description.Width});
  const UINT bottom = std::min({region.y + region.height, picture.content.height, description.Height});
  if (right > region.x && bottom > region.y) {
    const D3D11_BOX box{region.x, region.y, 0, right, bottom, 1};
    context->CopySubresourceRegion(target, 0, 0, 0, 0, picture.texture.get(), 0, &box);
  }
}

}  // namespace

RecordingSession::RecordingSession(SessionOptions options, const D3DContext& d3d,
                                   SessionObserver& observer)
    : options_(std::move(options)), d3d_(d3d), observer_(observer) {
  mixer_stop_.attach(CreateEventW(nullptr, TRUE, FALSE, nullptr));
  if (!mixer_stop_) {
    check_hr(HRESULT_FROM_WIN32(GetLastError()), ErrorCategory::native, "native.event-failed");
  }
}

RecordingSession::~RecordingSession() {
  try {
    stop();
  } catch (...) {
    log_event(LogLevel::error, "session.stop.failed");
  }
}

std::filesystem::path RecordingSession::segment_path(StreamKind stream, int ordinal) const {
  return options_.directory / to_wide(segment_file_name(stream, ordinal));
}

SessionStartInfo RecordingSession::start() {
  std::error_code directory_error;
  if (!std::filesystem::create_directory(options_.directory, directory_error)) {
    throw HostError(ErrorCategory::storage, "storage.session-directory-failed", false,
                    std::to_string(directory_error.value()));
  }

  try {
    journal_ = std::make_unique<Journal>(options_.directory / L"journal.ndjson");

    const auto on_picture = [this](const CapturedPicture& picture) { video_->add(picture); };
    const auto on_lost = [this] {
      fail(HostError(ErrorCategory::capture, "capture.source-closed", false));
    };
    // Where the processor has to encode, half as many pictures leave it time for
    // the programs being recorded (ADR-020).
    if (!has_hardware_encoder(d3d_)) {
      options_.fps_numerator = std::min(options_.fps_numerator, 30 * options_.fps_denominator);
    }
    // Windows need not draw a picture that the recording would leave out.
    const DisplayCapture::Options capture{
        options_.include_cursor,
        PictureSchedule::least_gap_hns(
            frame_time_hns(1, options_.fps_numerator, options_.fps_denominator))};
    const auto open = [&](const DisplayInfo& display,
                          PictureCallback on_its_picture) -> std::unique_ptr<FrameSource> {
      if (options_.synthetic_source) {
        return std::make_unique<SyntheticSource>(d3d_, on_its_picture, size_of(display.bounds));
      }
      return std::make_unique<DisplayCapture>(d3d_, display.monitor, capture, on_its_picture, on_lost);
    };
    if (options_.window != nullptr) {
      source_ = std::make_unique<DisplayCapture>(d3d_, options_.window, capture, on_picture, on_lost);
    } else if (options_.displays.size() == 1) {
      source_ = open(options_.displays.front(), on_picture);
    } else {
      source_ = std::make_unique<AllDisplays>(d3d_, options_.displays, open, on_picture);
    }

    const FrameSize source_size = source_->size();
    // A region keeps one rectangle of the display's frames (ADR-009).
    const FrameRegion kept =
        options_.region.value_or(FrameRegion{0, 0, source_size.width, source_size.height});
    const FrameSize capture_size{kept.width, kept.height};
    // As large as it is, where the encoder keeps up with that (ADR-018).
    const FrameSize size = largest_encodable(d3d_, recording_sizes(capture_size),
                                             options_.fps_numerator, options_.fps_denominator);
    kept_ = kept;

    VideoRecorder::Options video_options{options_.directory, kept, size};
    video_options.fps_numerator = options_.fps_numerator;
    video_options.fps_denominator = options_.fps_denominator;
    video_options.segment_hns = options_.segment_duration_ms * kHnsPerSecond / 1'000;
    auto recorder = std::make_unique<VideoRecorder>(
        video_options, d3d_, pause_clock_, worker_,
        VideoRecorder::Events{[this](const SegmentInfo& segment) {
                                record_segment(segment);
                                // Were a part of a picture ever wrong, it would not stay so (ADR-020).
                                source_->refresh();
                              },
                              [this](const HostError& error) { fail(error); },
                              [this] { report_metrics(); }});
    const EncoderInfo encoder = recorder->encoder();
    {
      std::lock_guard lock(state_mutex_);
      video_ = std::move(recorder);
    }

    const auto on_packet = [this](const std::int16_t* samples, std::uint32_t frames,
                                  std::int64_t qpc_hns, bool discontinuity) {
      on_audio_packet(samples, frames, qpc_hns, discontinuity);
    };
    if (options_.system_audio) {
      // System audio is source 0 of the mixer and a microphone, if any, source 1 (ADR-013).
      const auto into_mixer = [this](std::size_t index) -> AudioPacketCallback {
        return [this, index](const std::int16_t* samples, std::uint32_t frames,
                             std::int64_t qpc_hns, bool discontinuity) {
          // Nothing captured while paused is mixed (protocol 1.5).
          const auto kept = pause_clock_.keep_audio(qpc_hns, frames);
          if (kept.count > 0) {
            mixer_->push(index, samples + std::size_t{kept.skip} * kAudioChannels, kept.count,
                         kept.unpaused_hns, discontinuity);
          }
        };
      };
      if (options_.synthetic_system_audio) {
        system_source_ =
            std::make_unique<SyntheticAudioSource>(into_mixer(0), SyntheticTone::system);
      } else {
        system_source_ = WasapiCapture::system_audio(
            into_mixer(0), [this](const HostError& error) { lose_system_audio(error); });
      }
      if (options_.synthetic_audio) {
        audio_source_ = std::make_unique<SyntheticAudioSource>(into_mixer(1));
      } else if (options_.audio_endpoint) {
        audio_source_ = WasapiCapture::microphone(
            *options_.audio_endpoint, into_mixer(1),
            [this](const HostError& error) { lose_microphone(error); });
      }
    } else if (options_.synthetic_audio) {
      audio_source_ = std::make_unique<SyntheticAudioSource>(on_packet);
    } else if (options_.audio_endpoint) {
      audio_source_ = WasapiCapture::microphone(
          *options_.audio_endpoint, on_packet, [this](const HostError& error) { fail_audio(error); });
    }
    if (audio_source_ || system_source_) {
      aac_ = std::make_unique<AacEncoder>(kAudioSampleRate, kAudioChannels);
    }

    epoch_hns_ = qpc_now_hns();
    if (system_source_) {
      mixer_ = std::make_unique<AudioMixer>(2, epoch_hns_);
    }

    if (options_.track_pointer) {
      PointerStreamHeader header;
      header.session_id = options_.session_id;
      header.display_width = capture_size.width;
      header.display_height = capture_size.height;
      if (!options_.synthetic_source) {
        // A window is drawn, and its pointer shown, at the scale of the display it
        // is on. Of several displays the primary one's scale stands for all.
        const auto primary = std::ranges::find(options_.displays, true, &DisplayInfo::is_primary);
        header.dpi_scale = monitor_scale(
            options_.window != nullptr ? MonitorFromWindow(options_.window, MONITOR_DEFAULTTONEAREST)
            : primary != options_.displays.end() ? primary->monitor
                                                 : options_.displays.front().monitor);
      }
      pointer_writer_ = std::make_unique<PointerStreamWriter>(
          options_.directory / kPointerFileName, header, epoch_hns_);
      PointerEventCallback on_event = [this](const PointerEvent& event) {
        // Nothing done while paused is recorded (protocol 1.5).
        if (const auto at = pause_clock_.recorded(event.qpc_hns)) {
          PointerEvent recorded = event;
          recorded.qpc_hns = *at;
          pointer_writer_->append(recorded);
        }
      };
      if (options_.synthetic_source && options_.region) {
        // The synthetic pointer moves over the whole pattern; a region sees it from its corner.
        on_event = [append = on_event, kept, source_size](PointerEvent event) {
          event.x = (event.x * source_size.width - kept.x) / kept.width;
          event.y = (event.y * source_size.height - kept.y) / kept.height;
          append(event);
        };
      }
      if (options_.synthetic_source) {
        pointer_source_ = std::make_unique<SyntheticPointer>(on_event, epoch_hns_);
      } else if (options_.window != nullptr) {
        pointer_source_ = std::make_unique<DisplayPointerTracker>(options_.window, on_event,
                                                                  options_.own_process);
      } else {
        RECT area = bounds_of(options_.displays);
        if (options_.region) {
          area.left += static_cast<LONG>(options_.region->x);
          area.top += static_cast<LONG>(options_.region->y);
          area.right = area.left + static_cast<LONG>(options_.region->width);
          area.bottom = area.top + static_cast<LONG>(options_.region->height);
        }
        pointer_source_ =
            std::make_unique<DisplayPointerTracker>(area, on_event, options_.own_process);
      }
    }

    auto started = record("session-started");
    json::set_string(started, L"sessionId", options_.session_id);
    // Since protocol 1.3 the source's kind; a window by its ID, never its title.
    if (options_.window_id.empty()) {
      json::set_string(started, L"sourceKind", options_.region ? "region" : "display");
      json::set_string(started, L"displayId", options_.display_id);
      if (options_.region) {
        json::JsonObject region;
        json::set_int(region, L"x", options_.region->x);
        json::set_int(region, L"y", options_.region->y);
        json::set_int(region, L"width", options_.region->width);
        json::set_int(region, L"height", options_.region->height);
        json::set_object(started, L"region", region);
      }
    } else {
      json::set_string(started, L"sourceKind", "window");
      json::set_string(started, L"windowId", options_.window_id);
    }
    json::set_int(started, L"protocolMajor", kProtocolMajor);
    json::set_int(started, L"segmentDurationMs", options_.segment_duration_ms);
    json::JsonObject video;
    json::set_int(video, L"width", size.width);
    json::set_int(video, L"height", size.height);
    json::set_int(video, L"frameRateNumerator", options_.fps_numerator);
    json::set_int(video, L"frameRateDenominator", options_.fps_denominator);
    json::set_string(video, L"encoderName", encoder.name);
    json::set_bool(video, L"hardwareEncoder", encoder.hardware);
    json::set_object(started, L"video", video);
    if (audio_source_ || system_source_) {
      json::JsonObject audio;
      json::set_int(audio, L"sampleRateHz", kAudioSampleRate);
      json::set_int(audio, L"channels", kAudioChannels);
      // Since protocol 1.4: what the track holds (ADR-013).
      json::JsonArray sources;
      if (audio_source_) {
        sources.Append(json::JsonValue::CreateStringValue(L"microphone"));
      }
      if (system_source_) {
        sources.Append(json::JsonValue::CreateStringValue(L"system"));
      }
      json::set_array(audio, L"sources", sources);
      json::set_object(started, L"audio", audio);
    } else {
      json::set_null(started, L"audio");
    }
    if (pointer_writer_) {
      json::JsonObject pointer;
      json::set_string(pointer, L"fileName", "pointer.ndjson");
      json::set_object(started, L"pointer", pointer);
    } else {
      json::set_null(started, L"pointer");
    }
    journal_->append(started);

    source_->start();
    if (audio_source_) {
      audio_source_->start();
    }
    if (system_source_) {
      system_source_->start();
      mixer_thread_ = std::thread([this] { mixer_loop(); });
    }
    if (pointer_source_) {
      pointer_source_->start();
    }
    video_->start(epoch_hns_);
    started_ = true;
    return {size, encoder, audio_source_ != nullptr || system_source_ != nullptr};
  } catch (...) {
    cleanup_failed_start();
    throw;
  }
}

void RecordingSession::cleanup_failed_start() noexcept {
  if (pointer_source_) {
    pointer_source_->stop();
    pointer_source_.reset();
  }
  pointer_writer_.reset();
  if (audio_source_) {
    audio_source_->stop();
    audio_source_.reset();
  }
  if (system_source_) {
    system_source_->stop();
    system_source_.reset();
  }
  stop_mixer();
  mixer_.reset();
  aac_.reset();
  if (source_) {
    source_->stop();
    source_.reset();
  }
  video_.reset();
  journal_.reset();
  // Remove exactly the files this call created, then the (now empty) directory.
  std::error_code ignored;
  std::filesystem::remove(segment_path(StreamKind::video, 0), ignored);
  std::filesystem::remove(options_.directory / L"journal.ndjson", ignored);
  std::filesystem::remove(options_.directory / kPointerFileName, ignored);
  std::filesystem::remove(options_.directory, ignored);
}

// --- Audio ------------------------------------------------------------------

void RecordingSession::on_audio_packet(const std::int16_t* samples, std::uint32_t frames,
                                       std::int64_t qpc_hns, bool discontinuity) {
  if (audio_failed_ || frames == 0) {
    return;
  }
  // Nothing captured while paused is recorded (protocol 1.5).
  const auto kept = pause_clock_.keep_audio(qpc_hns, frames);
  if (kept.count == 0) {
    return;
  }
  samples += std::size_t{kept.skip} * kAudioChannels;
  frames = kept.count;
  try {
    const std::int64_t anchored =
        (kept.unpaused_hns - epoch_hns_) * kAudioSampleRate / kHnsPerSecond;
    const bool resumed = audio_resumed_.exchange(false);
    if (audio_position_ < 0) {
      // First packet: drop any audio captured before the epoch, and start the
      // stream at the epoch with silence up to this packet, so audio and video
      // share time zero.
      std::int64_t start = anchored;
      if (start < 0) {
        const std::int64_t skip = std::min<std::int64_t>(-start, frames);
        samples += skip * kAudioChannels;
        frames -= static_cast<std::uint32_t>(skip);
        start += skip;
        if (frames == 0) {
          return;
        }
      }
      audio_position_ = 0;
      write_silence(start);
    } else if (discontinuity || resumed) {
      if (discontinuity) {
        ++audio_discontinuities_;
      }
      // Fill the reported gap, or one around a pause, with silence so audio
      // stays in sync with video.
      const std::int64_t gap = anchored - audio_position_;
      if (gap > 0) {
        write_silence(std::min(gap, kMaxSilencePadFrames));
      }
    }
    write_audio(samples, frames);
  } catch (const HostError& error) {
    fail_audio(error);
  }
}

void RecordingSession::write_audio(const std::int16_t* samples, std::uint32_t frames) {
  // Nothing after the moment Stop was asked for, while the rest stops.
  const std::int64_t room = audio_end_frame_ - std::max<std::int64_t>(audio_position_, 0);
  if (room <= 0) {
    return;
  }
  frames = static_cast<std::uint32_t>(std::min<std::int64_t>(frames, room));
  aac_->encode(samples, frames,
               [this](IMFSample* frame, std::int64_t index) { write_aac_frame(frame, index); });
  audio_position_ += frames;
  audio_frames_ += frames;
}

void RecordingSession::write_silence(std::int64_t frames) {
  constexpr std::uint32_t kChunkFrames = kAudioSampleRate / 10;
  const std::vector<std::int16_t> silence(static_cast<size_t>(kChunkFrames) * kAudioChannels, 0);
  while (frames > 0) {
    const auto count = static_cast<std::uint32_t>(std::min<std::int64_t>(frames, kChunkFrames));
    write_audio(silence.data(), count);
    frames -= count;
  }
}

// AAC frame `index` covers PCM frames from index * 1024 on the session clock.
// It belongs to the segment its first frame falls in, so an audio segment ends
// within one AAC frame of a whole number of segment lengths.
void RecordingSession::write_aac_frame(IMFSample* frame, std::int64_t index) {
  const std::int64_t position = index * kAacFrameSamples;
  const std::int64_t segment =
      position / (options_.segment_duration_ms * kAudioSampleRate / 1'000);
  if (!audio_.writer || segment != audio_.segment) {
    begin_audio_segment(segment, position);
  }
  const std::int64_t offset = position - audio_.origin_frame;
  const std::int64_t time = audio_frames_to_hns(offset, kAudioSampleRate);
  const std::int64_t end = audio_frames_to_hns(offset + kAacFrameSamples, kAudioSampleRate);
  audio_.writer->write(frame, time, end - time);
  audio_.frames += kAacFrameSamples;
}

void RecordingSession::begin_audio_segment(std::int64_t segment, std::int64_t origin_frame) {
  close_audio_segment();
  const int ordinal = next_audio_ordinal_++;
  audio_ = {std::make_shared<AudioSegmentWriter>(segment_path(StreamKind::audio, ordinal),
                                                 aac_->output_type()),
            ordinal, segment, origin_frame, 0};
}

void RecordingSession::close_audio_segment() {
  if (!audio_.writer) {
    return;
  }
  AudioSegmentState state = std::move(audio_);
  audio_ = {};
  worker_.post([this, state] { finalize_audio_segment(state); });
}

void RecordingSession::finalize_audio_segment(const AudioSegmentState& state) {
  try {
    state.writer->finalize();
    const auto digest = hash_file(state.writer->path());

    SegmentInfo info;
    info.stream = StreamKind::audio;
    info.index = state.ordinal;
    info.file_name = segment_file_name(StreamKind::audio, state.ordinal);
    info.start_us = state.origin_frame * 1'000'000 / kAudioSampleRate;
    info.duration_us =
        (state.origin_frame + state.frames) * 1'000'000 / kAudioSampleRate - info.start_us;
    info.bytes = digest.bytes;
    info.sha256 = digest.sha256_hex;
    info.frames = state.frames;
    record_segment(info);
  } catch (const HostError& error) {
    log_event(LogLevel::error, "session.segment.finalize-failed", error);
  }
}

void RecordingSession::fail_audio(const HostError& error) noexcept {
  if (audio_failed_.exchange(true)) {
    return;
  }
  log_event(LogLevel::warn, "session.audio.failed", error);
  try {
    auto failed = record("stream-failed");
    json::set_string(failed, L"stream", "audio");
    json::set_string(failed, L"code", error.code());
    journal_->append(failed);
  } catch (...) {
  }
  observer_.on_stream_failed(options_.session_id, StreamKind::audio, error);
}

// --- Mixer (ADR-013) --------------------------------------------------------

void RecordingSession::mixer_loop() {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  while (WaitForSingleObject(mixer_stop_.get(), kMixIntervalMs) == WAIT_TIMEOUT) {
    mix_to(std::min<std::int64_t>(
        audio_frame_at(pause_clock_.unpaused(qpc_now_hns() - kMixLatencyHns), epoch_hns_),
        audio_end_frame_));
  }
  CoUninitialize();
}

void RecordingSession::mix_to(std::int64_t end_frame) {
  if (audio_failed_) {
    return;
  }
  mixed_.clear();
  mixer_->mix_until(end_frame, mixed_);
  audio_discontinuities_ = mixer_->reanchors();
  if (mixed_.empty()) {
    return;
  }
  try {
    if (audio_position_ < 0) {
      audio_position_ = 0;
    }
    write_audio(mixed_.data(), static_cast<std::uint32_t>(mixed_.size() / kAudioChannels));
  } catch (const HostError& error) {
    fail_audio(error);
  }
}

void RecordingSession::stop_mixer() noexcept {
  if (mixer_thread_.joinable()) {
    SetEvent(mixer_stop_.get());
    mixer_thread_.join();
  }
}

void RecordingSession::lose_microphone(const HostError& error) noexcept {
  // Its part of the mix falls silent; the track goes on with system audio.
  if (microphone_lost_.exchange(true)) {
    return;
  }
  log_event(LogLevel::warn, "session.microphone.lost", error);
  observer_.on_stream_failed(options_.session_id, StreamKind::audio, error);
}

void RecordingSession::lose_system_audio(const HostError& error) noexcept {
  // Its part of the mix falls silent; the track goes on with any microphone.
  if (system_audio_failed_.exchange(true)) {
    return;
  }
  log_event(LogLevel::warn, "session.system-audio.lost", error);
}

// --- Shared -----------------------------------------------------------------

void RecordingSession::record_segment(const SegmentInfo& segment) {
  {
    std::lock_guard lock(state_mutex_);
    segments_.push_back(segment);
  }
  journal_->append(segment_record(segment));
  observer_.on_segment_closed(options_.session_id, segment);
}

void RecordingSession::fail(const HostError& error) noexcept {
  {
    std::lock_guard lock(state_mutex_);
    if (failure_) {
      return;
    }
    failure_ = error;
    if (video_) {
      video_->end(elapsed_hns());
    }
  }
  log_event(LogLevel::error, "session.failed", error);
  try {
    auto failed = record("session-failed");
    json::set_string(failed, L"code", error.code());
    journal_->append(failed);
  } catch (...) {
  }
  observer_.on_session_failed(options_.session_id, error);
}

std::int64_t RecordingSession::elapsed_hns() const {
  return pause_clock_.unpaused(qpc_now_hns()) - epoch_hns_;
}

std::int64_t RecordingSession::pause() {
  if (started_ && !stopped_ && pause_clock_.pause(qpc_now_hns())) {
    auto paused = record("session-paused");
    json::set_int(paused, L"atUs", elapsed_us());
    journal_->append(paused);
    log_event(LogLevel::info, "session.paused");
  }
  return elapsed_us();
}

std::int64_t RecordingSession::resume() {
  if (started_ && !stopped_ && pause_clock_.resume(qpc_now_hns())) {
    // Where the recording picks up again: the journal and the reply say the same.
    const std::int64_t at_us = elapsed_us();
    audio_resumed_ = true;
    video_->wake();
    auto resumed = record("session-resumed");
    json::set_int(resumed, L"atUs", at_us);
    journal_->append(resumed);
    log_event(LogLevel::info, "session.resumed");
    return at_us;
  }
  return elapsed_us();
}

ScreenshotInfo RecordingSession::take_screenshot() {
  if (!started_ || stopped_) {
    throw HostError(ErrorCategory::capture, "capture.session-not-found", false);
  }
  // The recorded part of the newest picture, a pixel for each of the screen's.
  const auto picture = video_->newest();
  if (!picture) {
    throw HostError(ErrorCategory::capture, "capture.screenshot-unavailable", true);
  }
  const FrameSize size{kept_.width, kept_.height};
  D3D11_TEXTURE2D_DESC description{};
  description.Width = size.width;
  description.Height = size.height;
  description.MipLevels = 1;
  description.ArraySize = 1;
  description.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  description.SampleDesc.Count = 1;
  description.Usage = D3D11_USAGE_STAGING;
  description.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  winrt::com_ptr<ID3D11Texture2D> staging;
  check_hr(d3d_.device->CreateTexture2D(&description, nullptr, staging.put()),
           ErrorCategory::capture, "capture.screenshot-unavailable", true);
  copy_region(d3d_.context.get(), *picture, kept_, staging.get());
  D3D11_MAPPED_SUBRESOURCE mapped{};
  check_hr(d3d_.context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped),
           ErrorCategory::capture, "capture.screenshot-unavailable", true);
  ScreenshotInfo info{screenshot_file_name(next_screenshot_++), size};
  try {
    write_png(options_.directory / to_wide(info.file_name),
              static_cast<const std::uint8_t*>(mapped.pData), size.width, size.height,
              mapped.RowPitch);
  } catch (...) {
    d3d_.context->Unmap(staging.get(), 0);
    throw;
  }
  d3d_.context->Unmap(staging.get(), 0);
  return info;
}

void RecordingSession::report_metrics() {
  const VideoCounts video = video_->counts();
  SessionMetrics metrics;
  metrics.elapsed_us = elapsed_us();
  metrics.frames_captured = video.captured;
  metrics.frames_encoded = video.encoded;
  metrics.frames_dropped = video.dropped;
  metrics.audio_frames = audio_frames_;
  metrics.audio_discontinuities = audio_discontinuities_;
  observer_.on_metrics(options_.session_id, metrics);
}

SessionSummary RecordingSession::stop() {
  if (!started_ || stopped_) {
    return summary_;
  }
  stopped_ = true;
  // The recording ends where Stop was asked for; while paused, where the pause began.
  const std::int64_t end_hns = elapsed_hns();
  audio_end_frame_ = audio_frame_at(epoch_hns_ + end_hns, epoch_hns_);
  video_->end(end_hns);
  source_->stop();
  if (pointer_source_) {
    pointer_source_->stop();
  }
  if (pointer_writer_) {
    pointer_writer_->close();
  }
  video_->join();
  if (audio_source_) {
    audio_source_->stop();
  }
  if (system_source_) {
    system_source_->stop();
  }
  if (mixer_) {
    stop_mixer();
    // What the mixer still holds, up to the moment Stop was asked for.
    mix_to(audio_end_frame_);
    json::JsonObject context;
    json::set_int(context, L"reanchors", static_cast<std::int64_t>(mixer_->reanchors()));
    json::set_int(context, L"droppedFrames", static_cast<std::int64_t>(mixer_->dropped_frames()));
    log_event(LogLevel::info, "session.audio.mixed", context);
  }
  try {
    if (aac_) {
      aac_->drain([this](IMFSample* frame, std::int64_t index) { write_aac_frame(frame, index); });
    }
    close_audio_segment();
  } catch (...) {
    log_event(LogLevel::error, "session.audio.close-failed");
  }
  worker_.drain();

  {
    std::lock_guard lock(state_mutex_);
    summary_.segments = segments_;
    summary_.failure = failure_;
  }
  for (const auto& segment : summary_.segments) {
    summary_.duration_us = std::max(summary_.duration_us, segment.start_us + segment.duration_us);
  }
  const VideoCounts video = video_->counts();
  summary_.frames_captured = video.captured;
  summary_.frames_encoded = video.encoded;
  summary_.frames_dropped = video.dropped;
  summary_.audio_discontinuities = audio_discontinuities_;
  summary_.audio_failed = audio_failed_;
  summary_.system_audio_failed = system_audio_failed_;

  auto finalized = record("session-finalized");
  json::set_int(finalized, L"durationUs", summary_.duration_us);
  json::set_int(finalized, L"framesEncoded", static_cast<std::int64_t>(summary_.frames_encoded));
  json::set_int(finalized, L"framesDropped", static_cast<std::int64_t>(summary_.frames_dropped));
  json::set_int(finalized, L"segments", static_cast<std::int64_t>(summary_.segments.size()));
  journal_->append(finalized);
  return summary_;
}

}  // namespace usee::recorder_host
