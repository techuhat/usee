#pragma once

#include <optional>
#include <span>
#include <vector>

#include "capture/d3d_context.h"
#include "capture/frame_source.h"

namespace usee::recorder_host {

// Draws what the encoder takes from a captured picture: the kept region of it
// (ADR-009), averaged down when the recording is smaller, as BT.709 video-range
// NV12. The host's own because the converters Windows and drivers offer read
// only one pixel of every two for colour, and one of every four when they
// scale: text turned blue and yellow, and thin lines broke (ADR-016). It keeps
// what it has drawn, and draws no more than what changed since (ADR-020).
class PictureConverter {
 public:
  PictureConverter(const D3DContext& d3d, FrameRegion kept, FrameSize output);

  // Puts `picture`, which its texture holds all of, into `target`, a texture of
  // the output's size. `changed` is where it differs from the one before, which
  // for the first is all of the kept region. Black where the picture does not
  // reach. Queues the work on the GPU.
  void convert(const CapturedPicture& picture, std::span<const FrameRegion> changed,
               const Nv12Texture& target);

 private:
  // The part of the output that a part of the source shows in, for both planes.
  D3D11_RECT drawn_from(const FrameRegion& part) const;
  // Draws `parts` of the output with `shader`; `share` of its size is the target's.
  void draw(ID3D11PixelShader* shader, ID3D11RenderTargetView* target, LONG share,
            std::span<const D3D11_RECT> parts, ID3D11ShaderResourceView* picture,
            ID3D11Buffer* placement);
  // Writes `parts` of the output's brightness, without drawing them.
  void write_luma(std::span<const D3D11_RECT> parts, ID3D11ShaderResourceView* picture,
                  ID3D11Buffer* placement);

  winrt::com_ptr<ID3D11Device> device_;
  winrt::com_ptr<ID3D11DeviceContext> context_;
  FrameRegion kept_;
  FrameSize output_;

  winrt::com_ptr<ID3D11VertexShader> cover_;
  winrt::com_ptr<ID3D11PixelShader> average_;
  winrt::com_ptr<ID3D11PixelShader> luma_;
  winrt::com_ptr<ID3D11PixelShader> chroma_;
  winrt::com_ptr<ID3D11SamplerState> bilinear_;
  winrt::com_ptr<ID3D11RasterizerState> only_parts_;
  // Where the kept region lies in the captured picture.
  winrt::com_ptr<ID3D11Buffer> placement_;

  // The region at the output's size, when that is smaller.
  struct Scaled {
    winrt::com_ptr<ID3D11RenderTargetView> target;
    winrt::com_ptr<ID3D11ShaderResourceView> picture;
    winrt::com_ptr<ID3D11Buffer> placement;
  };
  std::optional<Scaled> scaled_;

  // Writes the brightness, on a graphics card that can: drawing into that plane
  // takes one several times as long (ADR-020). Windows' software device draws faster.
  struct Writer {
    winrt::com_ptr<ID3D11ComputeShader> shader;
    winrt::com_ptr<ID3D11Buffer> part;
  };
  std::optional<Writer> writer_;

  // The last picture, as the encoder takes it.
  Nv12Texture drawn_;
};

}  // namespace usee::recorder_host
