#include "pch.h"

#include "encode/picture_converter.h"

#include <cmath>

#include "util/host_error.h"

// Compiled from picture_converter.hlsl by CMakeLists.txt.
#include "average.h"
#include "chroma.h"
#include "cover.h"
#include "luma.h"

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

winrt::com_ptr<ID3D11ShaderResourceView> view_of(ID3D11Device* device, ID3D11Texture2D* texture) {
  winrt::com_ptr<ID3D11ShaderResourceView> view;
  check(device->CreateShaderResourceView(texture, nullptr, view.put()));
  return view;
}

}  // namespace

PictureConverter::PictureConverter(const D3DContext& d3d, FrameRegion kept, FrameSize output)
    : device_(d3d.device), context_(d3d.context), kept_(kept), output_(output) {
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

  D3D11_BUFFER_DESC buffer{};
  buffer.ByteWidth = sizeof(Placement);
  buffer.Usage = D3D11_USAGE_DEFAULT;
  buffer.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  check(device_->CreateBuffer(&buffer, nullptr, placement_.put()));

  if (kept.width != output.width || kept.height != output.height) {
    check(device_->CreatePixelShader(kAverageShader, sizeof(kAverageShader), nullptr, average_.put()));
    const auto texture = create_frame_texture(device_.get(), output.width, output.height);
    Scaled scaled;
    check(device_->CreateRenderTargetView(texture.get(), nullptr, scaled.target.put()));
    scaled.picture = view_of(device_.get(), texture.get());
    const Placement whole = place({0, 0, output.width, output.height}, output, output, output);
    const D3D11_SUBRESOURCE_DATA data{&whole, 0, 0};
    check(device_->CreateBuffer(&buffer, &data, scaled.placement.put()));
    scaled_ = std::move(scaled);
  }
}

void PictureConverter::convert(const CapturedPicture& picture, const Nv12Texture& target) {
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
  context_->RSSetState(nullptr);
  context_->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFF);
  context_->OMSetDepthStencilState(nullptr, 0);
  ID3D11SamplerState* const sampler = bilinear_.get();
  context_->PSSetSamplers(0, 1, &sampler);

  ID3D11ShaderResourceView* from = captured.get();
  ID3D11Buffer* where = placement_.get();
  if (scaled_) {
    draw(average_.get(), scaled_->target.get(), output_, from, where);
    from = scaled_->picture.get();
    where = scaled_->placement.get();
  }
  draw(luma_.get(), target.luma.get(), output_, from, where);
  draw(chroma_.get(), target.chroma.get(), {output_.width / 2, output_.height / 2}, from, where);

  // Hold on to none of the textures, and let the GPU begin at once.
  ID3D11ShaderResourceView* const no_picture = nullptr;
  context_->PSSetShaderResources(0, 1, &no_picture);
  context_->OMSetRenderTargets(0, nullptr, nullptr);
  context_->Flush();
}

void PictureConverter::draw(ID3D11PixelShader* shader, ID3D11RenderTargetView* target, FrameSize size,
                            ID3D11ShaderResourceView* picture, ID3D11Buffer* placement) {
  const D3D11_VIEWPORT viewport{0, 0, static_cast<float>(size.width), static_cast<float>(size.height), 0, 1};
  // The target first: the picture may be what the last draw drew into.
  context_->OMSetRenderTargets(1, &target, nullptr);
  context_->PSSetShaderResources(0, 1, &picture);
  context_->PSSetConstantBuffers(0, 1, &placement);
  context_->RSSetViewports(1, &viewport);
  context_->PSSetShader(shader, nullptr, 0);
  context_->Draw(3, 0);
}

}  // namespace usee::recorder_host
