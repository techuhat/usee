#pragma once

#include "capture/d3d_context.h"
#include "capture/frame_source.h"

namespace usee::recorder_host {

// Draws what the encoder takes from a captured picture: the kept region of it
// (ADR-009), averaged down when the recording is smaller, as BT.709 video-range
// NV12. The host's own because the converters Windows and drivers offer read
// only one pixel of every two for colour, and one of every four when they
// scale: text turned blue and yellow, and thin lines broke (ADR-016).
class PictureConverter {
 public:
  PictureConverter(const D3DContext& d3d, FrameRegion kept, FrameSize output);

  // Queues the drawing of `picture` into `target`, a texture of the output's
  // size, on the GPU. Black where the picture does not reach. Any thread.
  void convert(const CapturedPicture& picture, const Nv12Texture& target);

 private:
  void draw(ID3D11PixelShader* shader, ID3D11RenderTargetView* target, FrameSize size,
            ID3D11ShaderResourceView* picture, ID3D11Buffer* placement);

  winrt::com_ptr<ID3D11Device> device_;
  winrt::com_ptr<ID3D11DeviceContext> context_;
  FrameRegion kept_;
  FrameSize output_;

  winrt::com_ptr<ID3D11VertexShader> cover_;
  winrt::com_ptr<ID3D11PixelShader> average_;
  winrt::com_ptr<ID3D11PixelShader> luma_;
  winrt::com_ptr<ID3D11PixelShader> chroma_;
  winrt::com_ptr<ID3D11SamplerState> bilinear_;
  // Where the kept region lies in the captured picture.
  winrt::com_ptr<ID3D11Buffer> placement_;

  // The region at the output's size, when that is smaller.
  struct Scaled {
    winrt::com_ptr<ID3D11RenderTargetView> target;
    winrt::com_ptr<ID3D11ShaderResourceView> picture;
    winrt::com_ptr<ID3D11Buffer> placement;
  };
  std::optional<Scaled> scaled_;
};

}  // namespace usee::recorder_host
