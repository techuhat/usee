#include "pch.h"

#include "encode/picture_converter.h"

#include <cmath>

#include "util/host_error.h"

// Compiled from picture_converter.hlsl by CMakeLists.txt.
#include "average.h"
#include "chroma.h"
#include "cover.h"
#include "luma.h"
#include "write_luma.h"

namespace usee::recorder_host {

namespace {

// `Placement` in the shaders.
struct Placement {
  float origin[2];
  float scale[2];
  float first[2];
  float last[2];
  float end[2];
  float texel[2];
  unsigned taps[2];
  unsigned padding[2];
};

// `Part` there.
struct Part {
  unsigned corner[2];
  unsigned beyond[2];
};

void check(HRESULT hr) { check_hr(hr, ErrorCategory::capture, "capture.converter-unavailable"); }

// How many reads of two pixels it takes to cover the part of `from` pixels
// that one of `to` stands for, wherever that part begins (`tap` in the shaders).
unsigned taps_for(unsigned from, unsigned to) {
  const double side = static_cast<double>(from) / to;
  double most = 1;
  for (unsigned index = 0; index < to; ++index) {
    const double pixels = std::ceil((index + 1) * side - 0.01) - std::floor(index * side + 0.01);
    most = std::max(most, std::ceil(pixels / 2));
  }
  return static_cast<unsigned>(most);
}

// Where `kept` of a picture that fills `content` of a `texture` goes in `output`.
Placement place(FrameRegion kept, FrameSize content, FrameSize texture, FrameSize output) {
  const FrameSize end{std::min(content.width, texture.width), std::min(content.height, texture.height)};
  const auto part = [](unsigned value) { return static_cast<float>(value); };
  return {{part(kept.x), part(kept.y)},
          {part(kept.width) / part(output.width), part(kept.height) / part(output.height)},
          {part(kept.x) + 0.5f, part(kept.y) + 0.5f},
          {part(std::min(kept.x + kept.width, end.width)) - 0.5f,
           part(std::min(kept.y + kept.height, end.height)) - 0.5f},
          {part(end.width), part(end.height)},
          {1 / part(texture.width), 1 / part(texture.height)},
          {taps_for(kept.width, output.width), taps_for(kept.height, output.height)},
          {}};
}

// Of `size` bytes, which the GPU keeps.
winrt::com_ptr<ID3D11Buffer> constants(ID3D11Device* device, unsigned size, const void* content = nullptr) {
  D3D11_BUFFER_DESC description{};
  description.ByteWidth = size;
  description.Usage = D3D11_USAGE_DEFAULT;
  description.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  const D3D11_SUBRESOURCE_DATA data{content, 0, 0};
  winrt::com_ptr<ID3D11Buffer> buffer;
  check(device->CreateBuffer(&description, content != nullptr ? &data : nullptr, buffer.put()));
  return buffer;
}

winrt::com_ptr<ID3D11ShaderResourceView> view_of(ID3D11Device* device, ID3D11Texture2D* texture) {
  winrt::com_ptr<ID3D11ShaderResourceView> view;
  check(device->CreateShaderResourceView(texture, nullptr, view.put()));
  return view;
}

}  // namespace

PictureConverter::PictureConverter(const D3DContext& d3d, FrameRegion kept, FrameSize output)
    : device_(d3d.device),
      context_(d3d.context),
      kept_(kept),
      output_(output),
      drawn_(create_nv12_texture(d3d.device.get(), output, !d3d.is_software_adapter)) {
  check(device_->CreateVertexShader(kCoverShader, sizeof(kCoverShader), nullptr, cover_.put()));
  check(device_->CreatePixelShader(kLumaShader, sizeof(kLumaShader), nullptr, luma_.put()));
  check(device_->CreatePixelShader(kChromaShader, sizeof(kChromaShader), nullptr, chroma_.put()));

  D3D11_SAMPLER_DESC sampler{};
  sampler.Filter = D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT;
  sampler.AddressU = D3D11_TEXTURE_ADDRESS_CLAMP;
  sampler.AddressV = D3D11_TEXTURE_ADDRESS_CLAMP;
  sampler.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
  sampler.ComparisonFunc = D3D11_COMPARISON_NEVER;
  check(device_->CreateSamplerState(&sampler, bilinear_.put()));

  D3D11_RASTERIZER_DESC rasterizer{};
  rasterizer.FillMode = D3D11_FILL_SOLID;
  rasterizer.CullMode = D3D11_CULL_NONE;
  rasterizer.DepthClipEnable = TRUE;
  rasterizer.ScissorEnable = TRUE;
  check(device_->CreateRasterizerState(&rasterizer, only_parts_.put()));

  placement_ = constants(device_.get(), sizeof(Placement));
  if (drawn_.written_luma) {
    Writer writer{nullptr, constants(device_.get(), sizeof(Part))};
    check(device_->CreateComputeShader(kWriteLumaShader, sizeof(kWriteLumaShader), nullptr,
                                       writer.shader.put()));
    writer_ = std::move(writer);
  }

  if (kept.width != output.width || kept.height != output.height) {
    check(device_->CreatePixelShader(kAverageShader, sizeof(kAverageShader), nullptr, average_.put()));
    const auto texture = create_frame_texture(device_.get(), output.width, output.height);
    Scaled scaled;
    check(device_->CreateRenderTargetView(texture.get(), nullptr, scaled.target.put()));
    scaled.picture = view_of(device_.get(), texture.get());
    const Placement whole = place({0, 0, output.width, output.height}, output, output, output);
    scaled.placement = constants(device_.get(), sizeof(whole), &whole);
    scaled_ = std::move(scaled);
  }
}

D3D11_RECT PictureConverter::drawn_from(const FrameRegion& part) const {
  // Two pixels more on each side, to whole pairs: a sample of colour reads one
  // pixel beyond its pair, and rounding may put an edge into the next pixel.
  const auto side = [](unsigned from, unsigned length, unsigned origin, unsigned kept, unsigned output) {
    const auto place = [&](std::int64_t edge) { return (edge - origin) * output / kept; };
    const std::int64_t begin = (place(from) - 2) & ~std::int64_t{1};
    const std::int64_t end = (place(std::int64_t{from} + length) + 4) & ~std::int64_t{1};
    return std::pair{static_cast<LONG>(std::clamp<std::int64_t>(begin, 0, output)),
                     static_cast<LONG>(std::clamp<std::int64_t>(end, 0, output))};
  };
  const auto [left, right] = side(part.x, part.width, kept_.x, kept_.width, output_.width);
  const auto [top, bottom] = side(part.y, part.height, kept_.y, kept_.height, output_.height);
  return {left, top, right, bottom};
}

void PictureConverter::convert(const CapturedPicture& picture, std::span<const FrameRegion> changed,
                               const Nv12Texture& target) {
  std::vector<D3D11_RECT> parts;
  for (const FrameRegion& part : changed) {
    parts.push_back(drawn_from(part));
  }
  D3D11_TEXTURE2D_DESC description{};
  picture.texture->GetDesc(&description);
  const Placement placement =
      place(kept_, picture.content, {description.Width, description.Height}, output_);
  const auto captured = view_of(device_.get(), picture.texture.get());

  // Everything between here and the end is one step for the other threads that
  // draw with the same context.
  const DeviceLock lock(context_.get());
  context_->UpdateSubresource(placement_.get(), 0, nullptr, &placement, 0, 0);
  context_->IASetInputLayout(nullptr);
  context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  context_->VSSetShader(cover_.get(), nullptr, 0);
  context_->RSSetState(only_parts_.get());
  context_->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFF);
  context_->OMSetDepthStencilState(nullptr, 0);
  ID3D11SamplerState* const sampler = bilinear_.get();
  context_->PSSetSamplers(0, 1, &sampler);

  ID3D11ShaderResourceView* from = captured.get();
  ID3D11Buffer* where = placement_.get();
  if (scaled_) {
    draw(average_.get(), scaled_->target.get(), 1, parts, from, where);
    from = scaled_->picture.get();
    where = scaled_->placement.get();
  }
  if (!writer_) {
    draw(luma_.get(), drawn_.luma.get(), 1, parts, from, where);
  }
  draw(chroma_.get(), drawn_.chroma.get(), 2, parts, from, where);

  // Hold on to none of the textures, and let the GPU begin at once.
  ID3D11ShaderResourceView* const no_picture = nullptr;
  context_->PSSetShaderResources(0, 1, &no_picture);
  context_->OMSetRenderTargets(0, nullptr, nullptr);
  if (writer_) {
    write_luma(parts, from, where);
  }
  context_->CopyResource(target.texture.get(), drawn_.texture.get());
  context_->Flush();
}

void PictureConverter::draw(ID3D11PixelShader* shader, ID3D11RenderTargetView* target, LONG share,
                            std::span<const D3D11_RECT> parts, ID3D11ShaderResourceView* picture,
                            ID3D11Buffer* placement) {
  const D3D11_VIEWPORT viewport{0, 0, static_cast<float>(output_.width / share),
                                static_cast<float>(output_.height / share), 0, 1};
  // The target first: the picture may be what the last draw drew into.
  context_->OMSetRenderTargets(1, &target, nullptr);
  context_->PSSetShaderResources(0, 1, &picture);
  context_->PSSetConstantBuffers(0, 1, &placement);
  context_->RSSetViewports(1, &viewport);
  context_->PSSetShader(shader, nullptr, 0);
  for (const D3D11_RECT& part : parts) {
    const D3D11_RECT drawn{part.left / share, part.top / share, part.right / share, part.bottom / share};
    context_->RSSetScissorRects(1, &drawn);
    context_->Draw(3, 0);
  }
}

void PictureConverter::write_luma(std::span<const D3D11_RECT> parts, ID3D11ShaderResourceView* picture,
                                  ID3D11Buffer* placement) {
  ID3D11Buffer* const buffers[] = {placement, writer_->part.get()};
  ID3D11UnorderedAccessView* plane = drawn_.written_luma.get();
  context_->CSSetShader(writer_->shader.get(), nullptr, 0);
  context_->CSSetShaderResources(0, 1, &picture);
  context_->CSSetConstantBuffers(0, 2, buffers);
  context_->CSSetUnorderedAccessViews(0, 1, &plane, nullptr);
  for (const D3D11_RECT& part : parts) {
    const auto side = [](LONG value) { return static_cast<unsigned>(value); };
    const Part written{{side(part.left), side(part.top)}, {side(part.right), side(part.bottom)}};
    context_->UpdateSubresource(writer_->part.get(), 0, nullptr, &written, 0, 0);
    // The shader does 8 x 8 pixels at a time.
    context_->Dispatch((side(part.right - part.left) + 7) / 8, (side(part.bottom - part.top) + 7) / 8, 1);
  }
  plane = nullptr;
  picture = nullptr;
  context_->CSSetUnorderedAccessViews(0, 1, &plane, nullptr);
  context_->CSSetShaderResources(0, 1, &picture);
}

}  // namespace usee::recorder_host
