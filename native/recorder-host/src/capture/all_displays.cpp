#include "pch.h"

#include "capture/all_displays.h"

#include "util/host_error.h"

namespace usee::recorder_host {

AllDisplays::AllDisplays(const D3DContext& d3d, const std::vector<DisplayInfo>& displays,
                         const Open& open, PictureCallback on_picture)
    : device_(d3d.device), context_(d3d.context), on_picture_(std::move(on_picture)) {
  const RECT whole = bounds_of(displays);
  size_ = size_of(whole);
  first_.emplace(d3d, FrameRegion{0, 0, size_.width, size_.height});
  first_->update(black(size_));
  displays_.reserve(displays.size());
  for (const DisplayInfo& info : displays) {
    Display& display = displays_.emplace_back();
    display.corner = {static_cast<unsigned>(info.bounds.left - whole.left),
                      static_cast<unsigned>(info.bounds.top - whole.top)};
    display.size = size_of(info.bounds);
    display.source =
        open(info, [this, &display](const CapturedPicture& picture) { add(display, picture); });
  }
}

AllDisplays::~AllDisplays() { stop(); }

void AllDisplays::start() {
  for (const Display& display : displays_) {
    display.source->start();
  }
}

void AllDisplays::refresh() noexcept {
  for (const Display& display : displays_) {
    display.source->refresh();
  }
}

void AllDisplays::stop() noexcept {
  for (const Display& display : displays_) {
    display.source->stop();
  }
}

void AllDisplays::add(Display& display, CapturedPicture picture) {
  // A display that was given a larger resolution must not cover the one beside it.
  picture.content = {std::min(picture.content.width, display.size.width),
                     std::min(picture.content.height, display.size.height)};
  if (!picture.changed && picture.content != display.size) {
    // One that was given a smaller resolution leaves black behind.
    CapturedPicture framed = black(display.size);
    const D3D11_BOX box{0, 0, 0, picture.content.width, picture.content.height, 1};
    context_->CopySubresourceRegion(framed.texture.get(), 0, 0, 0, 0, picture.texture.get(), 0, &box);
    framed.time_hns = picture.time_hns;
    picture = std::move(framed);
  }
  picture.place = display.corner;

  std::lock_guard lock(mutex_);
  if (!first_) {
    on_picture_(picture);
    return;
  }
  first_->update(picture);
  display.seen = true;
  if (std::ranges::all_of(displays_, &Display::seen)) {
    on_picture_(*first_->picture());
    first_.reset();
  }
}

CapturedPicture AllDisplays::black(FrameSize size) const {
  CapturedPicture picture;
  picture.texture = create_frame_texture(device_.get(), size.width, size.height);
  picture.content = size;
  winrt::com_ptr<ID3D11RenderTargetView> target;
  check_hr(device_->CreateRenderTargetView(picture.texture.get(), nullptr, target.put()),
           ErrorCategory::capture, "capture.source-unavailable");
  constexpr float kBlack[4] = {0, 0, 0, 1};
  context_->ClearRenderTargetView(target.get(), kBlack);
  return picture;
}

}  // namespace usee::recorder_host
