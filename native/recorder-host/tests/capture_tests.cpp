#include "pch.h"

#include <cstdio>
#include <cstring>
#include <random>

#include <dwmapi.h>

#include "capture/display_capture.h"
#include "capture/standing_picture.h"
#include "test_harness.h"

using namespace usee::recorder_host;

// Windows' own capture, which no other test uses. These run only when somebody
// asks for them, with USEE_CAPTURE_TESTS=1 on an unlocked computer, and see
// nothing but a window of their own, behind all others.

namespace {

struct OwnWindow {
  OwnWindow() {
    WNDCLASSW look{};
    look.lpfnWndProc = DefWindowProcW;
    look.hInstance = GetModuleHandleW(nullptr);
    look.lpszClassName = L"usee-capture-test";
    look.hbrBackground = static_cast<HBRUSH>(GetStockObject(DKGRAY_BRUSH));
    RegisterClassW(&look);
    handle = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, look.lpszClassName,
                             L"usee: a test of its capture", WS_OVERLAPPEDWINDOW, 420, 260, 1200, 800,
                             nullptr, nullptr, look.hInstance, nullptr);
    CHECK(handle != nullptr);
    const DWM_WINDOW_CORNER_PREFERENCE square = DWMWCP_DONOTROUND;
    DwmSetWindowAttribute(handle, DWMWA_WINDOW_CORNER_PREFERENCE, &square, sizeof(square));
    SetWindowPos(handle, HWND_BOTTOM, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    canvas = GetDC(handle);
  }
  ~OwnWindow() {
    ReleaseDC(handle, canvas);
    DestroyWindow(handle);
    SetThreadDpiAwarenessContext(awareness_before);
  }

  SIZE size() const {
    RECT client{};
    GetClientRect(handle, &client);
    return {client.right, client.bottom};
  }

  static void wait(DWORD milliseconds) {
    const ULONGLONG until = GetTickCount64() + milliseconds;
    do {
      MSG message;
      while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
        DispatchMessageW(&message);
      }
      Sleep(1);
    } while (GetTickCount64() < until);
  }

  // Its own pixels are the capture's only for a thread that knows of scaling.
  DPI_AWARENESS_CONTEXT awareness_before =
      SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  HWND handle = nullptr;
  HDC canvas = nullptr;
};

// The window's picture as the recorder keeps it.
struct Watched {
  explicit Watched(HWND window)
      : capture(
            d3d, window, {.include_cursor = false, .least_interval_hns = 125'000},
            [this](const CapturedPicture& picture) {
              const std::lock_guard lock(mutex);
              ++(picture.changed ? in_parts : whole);
              standing.update(picture);
              standing.take_changes();
            },
            [this] { lost = true; }),
        standing(d3d, {0, 0, capture.size().width, capture.size().height}) {
    capture.start();
  }

  // How many pixels are not those that the window shows.
  std::size_t wrong(const OwnWindow& window) {
    // The window's, its frame left out.
    const SIZE size = window.size();
    BITMAPINFO format{};
    format.bmiHeader = {sizeof(BITMAPINFOHEADER), size.cx, -size.cy, 1, 32, BI_RGB, 0, 0, 0, 0, 0};
    void* bits = nullptr;
    const HDC memory = CreateCompatibleDC(window.canvas);
    const HBITMAP bitmap = CreateDIBSection(memory, &format, DIB_RGB_COLORS, &bits, nullptr, 0);
    const HGDIOBJ before = SelectObject(memory, bitmap);
    BitBlt(memory, 0, 0, size.cx, size.cy, window.canvas, 0, 0, SRCCOPY);
    GdiFlush();
    const auto* shown = static_cast<const std::uint32_t*>(bits);

    // The standing picture's, in a texture the processor can read.
    const std::lock_guard lock(mutex);
    CHECK(standing.picture().has_value());
    const FrameSize kept = capture.size();
    const FrameSize content = standing.picture()->content;
    const CD3D11_TEXTURE2D_DESC readable(DXGI_FORMAT_B8G8R8A8_UNORM, kept.width, kept.height, 1, 1, 0,
                                         D3D11_USAGE_STAGING, D3D11_CPU_ACCESS_READ);
    winrt::com_ptr<ID3D11Texture2D> staging;
    winrt::check_hresult(d3d.device->CreateTexture2D(&readable, nullptr, staging.put()));
    const D3D11_BOX box{0, 0, 0, std::min(kept.width, content.width), std::min(kept.height, content.height), 1};
    d3d.context->CopySubresourceRegion(staging.get(), 0, 0, 0, 0,
                                       standing.picture()->texture.get(), 0, &box);
    D3D11_MAPPED_SUBRESOURCE mapped{};
    winrt::check_hresult(d3d.context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));

    RECT frame{};
    DwmGetWindowAttribute(window.handle, DWMWA_EXTENDED_FRAME_BOUNDS, &frame, sizeof(frame));
    POINT origin{0, 0};
    ClientToScreen(window.handle, &origin);
    std::size_t count = 0;
    for (LONG y = 0; y < size.cy; ++y) {
      const LONG row = y + origin.y - frame.top;
      for (LONG x = 0; x < size.cx; ++x) {
        const LONG column = x + origin.x - frame.left;
        if (row >= static_cast<LONG>(kept.height) || column >= static_cast<LONG>(kept.width)) {
          continue;  // the window has grown since; a recording keeps its size
        }
        std::uint32_t pixel = 0;
        std::memcpy(&pixel, static_cast<const BYTE*>(mapped.pData) + row * mapped.RowPitch + column * 4, 4);
        count += ((pixel ^ shown[y * size.cx + x]) & 0xFFFFFF) != 0;
      }
    }
    d3d.context->Unmap(staging.get(), 0);
    SelectObject(memory, before);
    DeleteObject(bitmap);
    DeleteDC(memory);
    return count;
  }

  D3DContext d3d = create_d3d_context();
  std::mutex mutex;
  DisplayCapture capture;
  StandingPicture standing;
  int whole = 0;
  int in_parts = 0;
  std::atomic<bool> lost{false};
};

}  // namespace

TEST(the_parts_that_windows_gives_add_up_to_what_a_window_shows) {
  if (GetEnvironmentVariableW(L"USEE_CAPTURE_TESTS", nullptr, 0) == 0) {
    std::printf("not asked for, ");
    return;
  }
  const OwnWindow window;
  Watched watched(window.handle);
  std::mt19937 random(20);
  const auto pick = [&](int least, int most) {
    return std::uniform_int_distribution(least, std::max(least, most))(random);
  };
  for (int round = 0; round < 16; ++round) {
    if (round % 2 == 1) {
      SetWindowPos(window.handle, nullptr, 0, 0, pick(500, 1500), pick(400, 1000),
                   SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
    for (int change = 0; change < 60; ++change) {
      const SIZE size = window.size();
      const int x = pick(0, size.cx);
      const int y = pick(0, size.cy);
      const RECT box{x, y, x + pick(1, 200), y + pick(1, 120)};
      const COLORREF colour = RGB(pick(0, 255), pick(0, 255), pick(0, 255));
      switch (pick(0, 3)) {
        case 0:
          SetDCBrushColor(window.canvas, colour);
          FillRect(window.canvas, &box, static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
          break;
        case 1:
          SetTextColor(window.canvas, colour);
          TextOutW(window.canvas, x, y, L"a few words", 11);
          break;
        case 2:
          SetPixel(window.canvas, x, y, colour);
          break;
        default: {  // as a page is scrolled
          const RECT page{0, 0, size.cx / 2, size.cy / 2};
          ScrollDC(window.canvas, 0, pick(-30, 30), &page, &page, nullptr, nullptr);
        }
      }
      GdiFlush();
      if (pick(0, 2) == 0) {
        OwnWindow::wait(pick(1, 25));
      }
    }
    if (round % 4 == 3) {
      watched.capture.refresh();  // as after each segment
    }
    OwnWindow::wait(500);
    CHECK(watched.wrong(window) == 0);
  }
  CHECK(!watched.lost);
  std::printf("%d whole pictures and %d in parts, ", watched.whole, watched.in_parts);
}
