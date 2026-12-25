#include "pch.h"

#include "capture/synthetic_source.h"

#include "session/media_clock.h"
#include "util/host_error.h"

namespace usee::recorder_host {

std::vector<DisplayInfo> synthetic_displays() {
  std::vector<DisplayInfo> displays(2);
  displays[0].id = "synthetic-0";
  displays[0].name = "Synthetic test pattern";
  displays[0].bounds = {0, 0, 1280, 720};
  displays[0].refresh_rate_hz = 60;
  displays[1].bounds = {1280, 120, 1280 + 960, 720};
  displays[1].refresh_rate_hz = 60;
  return displays;
}

SyntheticSource::SyntheticSource(const D3DContext& d3d, PictureCallback on_picture, FrameSize size)
    : device_(d3d.device), on_picture_(std::move(on_picture)), size_(size) {
  context_ = d3d.context.as<ID3D11DeviceContext1>();
  for (auto& canvas : canvases_) {
    canvas = std::make_shared<Canvas>();
    canvas->texture = create_frame_texture(device_.get(), size_.width, size_.height);
    check_hr(device_->CreateRenderTargetView(canvas->texture.get(), nullptr, canvas->target.put()),
             ErrorCategory::capture, "capture.source-unavailable");
  }
}

SyntheticSource::~SyntheticSource() { stop(); }

void SyntheticSource::start() {
  origin_hns_ = qpc_now_hns();
  running_ = true;
  thread_ = std::thread([this] { run(); });
}

void SyntheticSource::stop() noexcept {
  running_ = false;
  if (thread_.joinable()) {
    thread_.join();
  }
}

void SyntheticSource::run() {
  constexpr std::int64_t kHertz = 60;
  constexpr std::int64_t kStepFrames = kHertz / 4;
  constexpr std::int64_t kStretchFrames = 2 * kHertz;  // busy, then quiet
  constexpr std::int64_t kSteps = 16;                  // a lap of the box every 4 seconds
  constexpr LONG kTile = 80;                           // 16 x 9 tiles
  constexpr LONG kBox = 160;

  const float background[4] = {0.08f, 0.10f, 0.25f, 1.0f};
  const float tile[4] = {0.16f, 0.24f, 0.45f, 1.0f};
  const float box[4] = {0.95f, 0.75f, 0.2f, 1.0f};
  const auto box_at = [&](std::int64_t step) {
    const LONG left = static_cast<LONG>(step % kSteps * (size_.width - kBox) / (kSteps - 1));
    return D3D11_RECT{left, 280, left + kBox, 280 + kBox};
  };
  // Draws `part` of the pattern as it is at `step`, and nothing around it.
  const auto draw = [&](ID3D11RenderTargetView* target, const D3D11_RECT& part, std::int64_t step) {
    const auto fill = [&](const float (&colour)[4], const D3D11_RECT& shape) {
      D3D11_RECT inside{};
      if (IntersectRect(&inside, &shape, &part)) {
        context_->ClearView(target, colour, &inside, 1);
      }
    };
    fill(background, part);
    for (LONG row = part.top / kTile; row * kTile < part.bottom; ++row) {
      for (LONG column = row % 2; column * kTile < part.right; column += 2) {
        fill(tile, {column * kTile, row * kTile, (column + 1) * kTile, (row + 1) * kTile});
      }
    }
    fill(box, box_at(step));
  };

  const winrt::handle refresh{CreateWaitableTimerExW(
      nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS)};
  std::int64_t shown_step = -1;
  while (running_) {
    const std::int64_t frame = (qpc_now_hns() - origin_hns_) * kHertz / kHnsPerSecond;
    const std::int64_t step = frame / kStepFrames;
    const auto free = std::find_if(canvases_.begin(), canvases_.end(),
                                   [](const auto& canvas) { return canvas.use_count() == 1; });
    if (free != canvases_.end() && (frame / kStretchFrames % 2 == 0 || step != shown_step)) {
      ID3D11RenderTargetView* const target = (*free)->target.get();
      CapturedPicture picture{(*free)->texture, size_, origin_hns_ + frame_time_hns(frame, kHertz, 1), *free};
      if (whole_.exchange(false)) {
        draw(target, {0, 0, static_cast<LONG>(size_.width), static_cast<LONG>(size_.height)}, step);
      } else {
        // Where the box was and where it is, be it the same place.
        picture.changed.emplace();
        for (const D3D11_RECT& part : {box_at(shown_step), box_at(step)}) {
          draw(target, part, step);
          picture.changed->push_back({static_cast<unsigned>(part.left), static_cast<unsigned>(part.top),
                                      static_cast<unsigned>(kBox), static_cast<unsigned>(kBox)});
        }
      }
      on_picture_(picture);
      shown_step = step;
    }

    LARGE_INTEGER wait{};  // negative: from now, in 100 ns units
    wait.QuadPart = std::min<std::int64_t>(
        qpc_now_hns() - origin_hns_ - frame_time_hns(frame + 1, kHertz, 1), -1);
    if (SetWaitableTimer(refresh.get(), &wait, 0, nullptr, nullptr, FALSE)) {
      WaitForSingleObject(refresh.get(), INFINITE);
    }
  }
}

}  // namespace usee::recorder_host
