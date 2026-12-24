#include "pch.h"

#include "capture/synthetic_source.h"

#include "session/media_clock.h"
#include "util/host_error.h"

namespace usee::recorder_host {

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

  std::vector<D3D11_RECT> tiles;
  for (LONG row = 0; row * kTile < static_cast<LONG>(size_.height); ++row) {
    for (LONG column = row % 2; column * kTile < static_cast<LONG>(size_.width); column += 2) {
      tiles.push_back({column * kTile, row * kTile, (column + 1) * kTile, (row + 1) * kTile});
    }
  }
  const float background[4] = {0.08f, 0.10f, 0.25f, 1.0f};
  const float tile[4] = {0.16f, 0.24f, 0.45f, 1.0f};
  const float box[4] = {0.95f, 0.75f, 0.2f, 1.0f};

  const winrt::handle refresh{CreateWaitableTimerExW(
      nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS)};
  std::int64_t shown_step = -1;
  while (running_) {
    const std::int64_t frame = (qpc_now_hns() - origin_hns_) * kHertz / kHnsPerSecond;
    const std::int64_t step = frame / kStepFrames;
    const auto free = std::find_if(canvases_.begin(), canvases_.end(),
                                   [](const auto& canvas) { return canvas.use_count() == 1; });
    if (free != canvases_.end() && (frame / kStretchFrames % 2 == 0 || step != shown_step)) {
      const LONG left = static_cast<LONG>(step % kSteps * (size_.width - kBox) / (kSteps - 1));
      const D3D11_RECT rect{left, 280, left + kBox, 280 + kBox};
      ID3D11RenderTargetView* const target = (*free)->target.get();
      context_->ClearView(target, background, nullptr, 0);
      context_->ClearView(target, tile, tiles.data(), static_cast<UINT>(tiles.size()));
      context_->ClearView(target, box, &rect, 1);
      on_picture_({(*free)->texture, size_, origin_hns_ + frame_time_hns(frame, kHertz, 1), *free});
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
