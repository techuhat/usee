#pragma once

#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>

#include "capture/frame_source.h"

namespace usee::recorder_host {

// One Direct3D 11 device shared by capture, the frame store and Media
// Foundation. It is multithread-protected because WGC callbacks, the encoder
// thread and MF's own threads all use the immediate context.
struct D3DContext {
  winrt::com_ptr<ID3D11Device> device;
  winrt::com_ptr<ID3D11DeviceContext> context;
  winrt::com_ptr<IMFDXGIDeviceManager> device_manager;
  winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice capture_device{nullptr};
  bool is_software_adapter = false;
};

// Hardware adapter first; WARP when no usable GPU exists, or when `software` asks for it.
D3DContext create_d3d_context(bool software = false);

// Keeps other threads off the shared immediate context while it lives, so
// that a run of state changes and draws stays one step.
class DeviceLock {
 public:
  explicit DeviceLock(ID3D11DeviceContext* context) {
    winrt::check_hresult(context->QueryInterface(IID_PPV_ARGS(lock_.put())));
    lock_->Enter();
  }
  ~DeviceLock() { lock_->Leave(); }

  DeviceLock(const DeviceLock&) = delete;
  DeviceLock& operator=(const DeviceLock&) = delete;

 private:
  winrt::com_ptr<ID3D11Multithread> lock_;
};

// A BGRA texture usable as a copy target, render target and shader input.
winrt::com_ptr<ID3D11Texture2D> create_frame_texture(ID3D11Device* device, unsigned width,
                                                     unsigned height);

// The encoder's input: an NV12 texture whose planes the GPU draws into.
struct Nv12Texture {
  winrt::com_ptr<ID3D11Texture2D> texture;
  winrt::com_ptr<ID3D11RenderTargetView> luma;
  winrt::com_ptr<ID3D11RenderTargetView> chroma;  // Cb and Cr, half as wide and high
  // For a compute shader to write; null unless asked for, and where the graphics card has none.
  winrt::com_ptr<ID3D11UnorderedAccessView> written_luma;
};

// Of an even width and height.
Nv12Texture create_nv12_texture(ID3D11Device* device, FrameSize size, bool written = false);

}  // namespace usee::recorder_host
