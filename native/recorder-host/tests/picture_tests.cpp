#include "pch.h"

#include <cmath>
#include <cstring>

#include "capture/d3d_context.h"
#include "encode/output_size.h"
#include "encode/picture_converter.h"
#include "encode/sample_pool.h"
#include "encode/video_segment_writer.h"
#include "media/segment_merger.h"
#include "session/media_clock.h"
#include "test_harness.h"

using namespace usee::recorder_host;

namespace {

struct Rgb {
  double r = 0;
  double g = 0;
  double b = 0;
};

// A picture in memory, a pixel at a time.
class Bitmap {
 public:
  Bitmap(unsigned width, unsigned height, Rgb colour = {})
      : width(width), height(height), pixels(std::size_t{width} * height, colour) {}

  Rgb& at(unsigned x, unsigned y) { return pixels[std::size_t{y} * width + x]; }
  // The pixel there, or the closest one for a place outside.
  const Rgb& nearest(std::int64_t x, std::int64_t y) const {
    const auto column = std::clamp<std::int64_t>(x, 0, width - 1);
    const auto row = std::clamp<std::int64_t>(y, 0, height - 1);
    return pixels[static_cast<std::size_t>(row * width + column)];
  }

  unsigned width;
  unsigned height;
  std::vector<Rgb> pixels;
};

// Every pixel its own colour, so a wrong place or weight shows; the same each run.
Bitmap noise(unsigned width, unsigned height) {
  Bitmap bitmap(width, height);
  std::uint32_t seed = 7;
  const auto next = [&seed] {
    seed = seed * 1'103'515'245u + 12'345u;
    return static_cast<double>((seed >> 16) & 0xFF);
  };
  for (Rgb& pixel : bitmap.pixels) {
    pixel = {next(), next(), next()};
  }
  return bitmap;
}

// Text as ClearType draws it, one-pixel stems on white whose left edge is
// reddish and right edge bluish, three pixels apart so that they start on even
// columns and on odd ones.
Bitmap cleartype(unsigned width, unsigned height) {
  Bitmap bitmap(width, height, {255, 255, 255});
  for (unsigned y = 0; y < height; ++y) {
    for (unsigned x = 3; x + 6 < width; x += 7) {
      bitmap.at(x, y) = {255, 170, 60};
      bitmap.at(x + 1, y) = {0, 0, 0};
      bitmap.at(x + 2, y) = {60, 170, 255};
    }
  }
  return bitmap;
}

// A page of small print: a letter of random dots in every 8 x 12 pixels.
Bitmap small_print(unsigned width, unsigned height, std::uint32_t seed) {
  Bitmap bitmap(width, height, {255, 255, 255});
  for (unsigned top = 2; top + 9 < height; top += 12) {
    for (unsigned left = 2; left + 6 < width; left += 8) {
      seed = seed * 1'103'515'245u + 12'345u;
      for (unsigned dot = 0; dot < 5 * 6; ++dot) {
        if (((seed >> dot) & 1) != 0) {
          bitmap.at(left + dot % 5, top + dot / 5) = {30, 30, 30};
        }
      }
    }
  }
  return bitmap;
}

CapturedPicture picture_of(const D3DContext& d3d, const Bitmap& bitmap) {
  std::vector<std::uint32_t> bgra(bitmap.pixels.size());
  for (std::size_t index = 0; index < bgra.size(); ++index) {
    const Rgb& pixel = bitmap.pixels[index];
    bgra[index] = 0xFF000000u | (static_cast<std::uint32_t>(pixel.r) << 16) |
                  (static_cast<std::uint32_t>(pixel.g) << 8) | static_cast<std::uint32_t>(pixel.b);
  }
  CapturedPicture picture;
  picture.texture = create_frame_texture(d3d.device.get(), bitmap.width, bitmap.height);
  picture.content = {bitmap.width, bitmap.height};
  d3d.context->UpdateSubresource(picture.texture.get(), 0, nullptr, bgra.data(), bitmap.width * 4, 0);
  return picture;
}

// What the encoder is given, or gives back once decoded: 8-bit planes.
struct Planes {
  unsigned width = 0;
  unsigned height = 0;
  std::vector<std::uint8_t> luma;
  std::vector<std::uint8_t> chroma;  // Cb and Cr in turn

  int y(unsigned x, unsigned row) const { return luma[std::size_t{row} * width + x]; }
  int cb(unsigned x, unsigned row) const { return chroma[std::size_t{row} * width + x * 2]; }
  int cr(unsigned x, unsigned row) const { return chroma[std::size_t{row} * width + x * 2 + 1]; }
};

Planes read_back(const D3DContext& d3d, ID3D11Texture2D* texture) {
  D3D11_TEXTURE2D_DESC description{};
  texture->GetDesc(&description);
  description.Usage = D3D11_USAGE_STAGING;
  description.BindFlags = 0;
  description.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  winrt::com_ptr<ID3D11Texture2D> staging;
  winrt::check_hresult(d3d.device->CreateTexture2D(&description, nullptr, staging.put()));
  d3d.context->CopyResource(staging.get(), texture);
  D3D11_MAPPED_SUBRESOURCE mapped{};
  winrt::check_hresult(d3d.context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
  Planes planes{description.Width, description.Height, {}, {}};
  const auto* rows = static_cast<const std::uint8_t*>(mapped.pData);
  for (unsigned row = 0; row < planes.height; ++row) {
    const auto* from = rows + std::size_t{row} * mapped.RowPitch;
    planes.luma.insert(planes.luma.end(), from, from + planes.width);
  }
  for (unsigned row = 0; row < planes.height / 2; ++row) {
    const auto* from = rows + std::size_t{planes.height + row} * mapped.RowPitch;
    planes.chroma.insert(planes.chroma.end(), from, from + planes.width);
  }
  d3d.context->Unmap(staging.get(), 0);
  return planes;
}

Planes converted(const D3DContext& d3d, const CapturedPicture& picture, FrameRegion kept,
                 FrameSize output) {
  PictureConverter converter(d3d, kept, output);
  const Nv12Texture target = create_nv12_texture(d3d.device.get(), output);
  converter.convert(picture, target);
  return read_back(d3d, target.texture.get());
}

Planes converted(const D3DContext& d3d, const Bitmap& bitmap) {
  return converted(d3d, picture_of(d3d, bitmap), {0, 0, bitmap.width, bitmap.height},
                   {bitmap.width, bitmap.height});
}

double luma_of(const Rgb& pixel) {
  return 0.2126 * pixel.r + 0.7152 * pixel.g + 0.0722 * pixel.b;
}

// The conversion the host promises, worked out a pixel at a time: BT.709 video
// range, each chroma sample from the 4 x 4 pixels around its middle, weighed
// 1 3 3 1 both ways.
Planes expected(const Bitmap& bitmap) {
  Planes planes{bitmap.width, bitmap.height, {}, {}};
  const auto level = [](double value) {
    return static_cast<std::uint8_t>(std::clamp(std::lround(value), 0L, 255L));
  };
  for (const Rgb& pixel : bitmap.pixels) {
    planes.luma.push_back(level(16 + 219 * luma_of(pixel) / 255));
  }
  constexpr double kWeights[] = {1, 3, 3, 1};
  for (unsigned row = 0; row < bitmap.height / 2; ++row) {
    for (unsigned column = 0; column < bitmap.width / 2; ++column) {
      Rgb mean;
      for (int dy = 0; dy < 4; ++dy) {
        for (int dx = 0; dx < 4; ++dx) {
          const Rgb& pixel = bitmap.nearest(std::int64_t{column} * 2 + dx - 1, std::int64_t{row} * 2 + dy - 1);
          const double weight = kWeights[dx] * kWeights[dy] / 64;
          mean.r += weight * pixel.r;
          mean.g += weight * pixel.g;
          mean.b += weight * pixel.b;
        }
      }
      const double y = luma_of(mean);
      planes.chroma.push_back(level(128 + 224 * (mean.b - y) / 1.8556 / 255));
      planes.chroma.push_back(level(128 + 224 * (mean.r - y) / 1.5748 / 255));
    }
  }
  return planes;
}

// Each output pixel the mean of the square of the picture it stands for.
Bitmap averaged(const Bitmap& bitmap, unsigned width, unsigned height) {
  Bitmap result(width, height);
  const double across = static_cast<double>(bitmap.width) / width;
  const double down = static_cast<double>(bitmap.height) / height;
  const auto overlap = [](double from, double to, unsigned pixel) {
    return std::max(0.0, std::min(to, pixel + 1.0) - std::max(from, static_cast<double>(pixel)));
  };
  for (unsigned y = 0; y < height; ++y) {
    for (unsigned x = 0; x < width; ++x) {
      Rgb sum;
      for (auto row = static_cast<unsigned>(y * down); row < bitmap.height && row < (y + 1) * down; ++row) {
        for (auto column = static_cast<unsigned>(x * across);
             column < bitmap.width && column < (x + 1) * across; ++column) {
          const double weight = overlap(x * across, (x + 1) * across, column) *
                                overlap(y * down, (y + 1) * down, row) / (across * down);
          const Rgb& pixel = bitmap.nearest(column, row);
          sum.r += weight * pixel.r;
          sum.g += weight * pixel.g;
          sum.b += weight * pixel.b;
        }
      }
      result.at(x, y) = sum;
    }
  }
  return result;
}

int largest_difference(const std::vector<std::uint8_t>& a, const std::vector<std::uint8_t>& b) {
  CHECK(a.size() == b.size());
  int largest = 0;
  for (std::size_t index = 0; index < a.size(); ++index) {
    largest = std::max(largest, std::abs(int{a[index]} - int{b[index]}));
  }
  return largest;
}

// The software adapter too, which a computer without a GPU records with.
std::vector<D3DContext> every_adapter() {
  std::vector<D3DContext> adapters{create_d3d_context()};
  if (!adapters.front().is_software_adapter) {
    adapters.push_back(create_d3d_context(true));
  }
  return adapters;
}

std::filesystem::path test_file(const wchar_t* name) {
  const auto path = std::filesystem::temp_directory_path() /
                    (L"recorder-host-" + std::to_wstring(GetCurrentProcessId()) + L"-" + name);
  std::error_code ignored;
  std::filesystem::remove(path, ignored);
  return path;
}

// The times of `count` pictures, one a frame.
std::vector<std::int64_t> every_frame(std::size_t count) {
  std::vector<std::int64_t> times;
  for (std::size_t index = 0; index < count; ++index) {
    times.push_back(frame_time_hns(static_cast<std::int64_t>(index), 60, 1));
  }
  return times;
}

// Records `pictures`, one at each of `times_hns`, the last one for a frame.
void record(const D3DContext& d3d, VideoInputMode mode, const std::filesystem::path& path,
            const std::vector<Bitmap>& pictures, const std::vector<std::int64_t>& times_hns) {
  VideoFormat format;
  format.size = {pictures.front().width, pictures.front().height};
  VideoSegmentWriter writer(path, format, d3d, mode);
  auto pool = winrt::make_self<SamplePool>(d3d.device.get(), format.size, 4);
  PictureConverter converter(d3d, {0, 0, format.size.width, format.size.height}, format.size);
  for (std::size_t index = 0; index < pictures.size(); ++index) {
    auto lease = pool->acquire();
    for (int wait = 0; !lease && wait < 5'000; ++wait) {
      std::this_thread::sleep_for(std::chrono::milliseconds(1));
      lease = pool->acquire();
    }
    CHECK(lease.has_value());
    converter.convert(picture_of(d3d, pictures[index]), *lease->target);
    writer.write(lease->sample.get(), lease->target->texture.get(), times_hns[index], kHnsPerSecond / 60);
  }
  writer.finalize();
}

// Every picture of a recording, decoded, in the order it is shown.
struct Shown {
  std::int64_t time_hns = 0;
  Planes planes;
};

constexpr DWORD kVideoStream = static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM);

std::vector<Shown> decoded(const std::filesystem::path& path) {
  winrt::com_ptr<IMFSourceReader> reader;
  winrt::check_hresult(MFCreateSourceReaderFromURL(path.c_str(), nullptr, reader.put()));
  winrt::com_ptr<IMFMediaType> type;
  winrt::check_hresult(MFCreateMediaType(type.put()));
  winrt::check_hresult(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
  winrt::check_hresult(type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12));
  winrt::check_hresult(reader->SetCurrentMediaType(kVideoStream, nullptr, type.get()));
  std::vector<Shown> shown;
  for (;;) {
    DWORD flags = 0;
    LONGLONG time = 0;
    winrt::com_ptr<IMFSample> sample;
    winrt::check_hresult(reader->ReadSample(kVideoStream, 0, nullptr, &flags, &time, sample.put()));
    if ((flags & MF_SOURCE_READERF_ENDOFSTREAM) != 0) {
      return shown;
    }
    if (!sample) {
      continue;
    }
    winrt::com_ptr<IMFMediaType> current;
    winrt::check_hresult(reader->GetCurrentMediaType(kVideoStream, current.put()));
    UINT32 width = 0;
    UINT32 height = 0;
    winrt::check_hresult(MFGetAttributeSize(current.get(), MF_MT_FRAME_SIZE, &width, &height));
    winrt::com_ptr<IMFMediaBuffer> buffer;
    winrt::check_hresult(sample->ConvertToContiguousBuffer(buffer.put()));
    BYTE* bytes = nullptr;
    DWORD length = 0;
    winrt::check_hresult(buffer->Lock(&bytes, nullptr, &length));
    // The decoder's rows may run on past the picture, to a whole macroblock.
    CHECK(length >= width * height * 3 / 2);
    Planes planes{width, height, {bytes, bytes + std::size_t{width} * height}, {}};
    const auto* chroma = bytes + length / 3 * 2;
    planes.chroma.assign(chroma, chroma + std::size_t{width} * height / 2);
    buffer->Unlock();
    shown.push_back({time, std::move(planes)});
  }
}

// How many bytes each picture takes in the file.
std::vector<DWORD> coded_sizes(const std::filesystem::path& path) {
  winrt::com_ptr<IMFSourceReader> reader;
  winrt::check_hresult(MFCreateSourceReaderFromURL(path.c_str(), nullptr, reader.put()));
  std::vector<DWORD> sizes;
  for (;;) {
    DWORD flags = 0;
    winrt::com_ptr<IMFSample> sample;
    winrt::check_hresult(reader->ReadSample(kVideoStream, 0, nullptr, &flags, nullptr, sample.put()));
    if ((flags & MF_SOURCE_READERF_ENDOFSTREAM) != 0) {
      return sizes;
    }
    if (sample) {
      winrt::check_hresult(sample->GetTotalLength(&sizes.emplace_back()));
    }
  }
}

// How close the brightness of a picture is to the wanted one, in decibels:
// about 30 looks soft, 45 cannot be told from the original.
double sharpness(const Planes& shown, const Planes& wanted) {
  CHECK(shown.width == wanted.width && shown.height >= wanted.height);
  double squares = 0;
  for (std::size_t index = 0; index < wanted.luma.size(); ++index) {
    const double difference = int{shown.luma[index]} - int{wanted.luma[index]};
    squares += difference * difference;
  }
  return 10 * std::log10(255.0 * 255.0 * static_cast<double>(wanted.luma.size()) / std::max(squares, 1.0));
}

winrt::com_ptr<IMFMediaType> file_type(const std::filesystem::path& path) {
  winrt::com_ptr<IMFSourceReader> reader;
  winrt::check_hresult(MFCreateSourceReaderFromURL(path.c_str(), nullptr, reader.put()));
  winrt::com_ptr<IMFMediaType> type;
  winrt::check_hresult(reader->GetCurrentMediaType(kVideoStream, type.put()));
  return type;
}

void check_says_bt709(const std::filesystem::path& path) {
  const auto type = file_type(path);
  UINT32 value = 0;
  CHECK(SUCCEEDED(type->GetUINT32(MF_MT_YUV_MATRIX, &value)) && value == MFVideoTransferMatrix_BT709);
  CHECK(SUCCEEDED(type->GetUINT32(MF_MT_VIDEO_PRIMARIES, &value)) && value == MFVideoPrimaries_BT709);
  CHECK(SUCCEEDED(type->GetUINT32(MF_MT_TRANSFER_FUNCTION, &value)) && value == MFVideoTransFunc_709);
}

}  // namespace

TEST(converter_weighs_every_pixel_as_promised) {
  for (const D3DContext& d3d : every_adapter()) {
    const Bitmap bitmap = noise(64, 36);
    const Planes result = converted(d3d, bitmap);
    const Planes wanted = expected(bitmap);
    CHECK(largest_difference(result.luma, wanted.luma) <= 1);
    CHECK(largest_difference(result.chroma, wanted.chroma) <= 1);
  }
}

TEST(converter_keeps_the_greys_of_cleartype_text) {
  for (const D3DContext& d3d : every_adapter()) {
    const Planes result = converted(d3d, cleartype(140, 32));
    // The coloured edges of a stem cancel out, whichever column it starts on.
    // Reading every second pixel, as the driver does, leaves 50 levels and more.
    for (const std::uint8_t level : result.chroma) {
      CHECK(std::abs(int{level} - 128) <= 22);
    }
  }
}

TEST(converter_averages_a_larger_screen) {
  for (const D3DContext& d3d : every_adapter()) {
    const Bitmap screen = noise(96, 48);
    const FrameSize sizes[] = {{48, 24}, {64, 32}, {72, 36}, {38, 18}};  // 2:1, 3:2, 4:3 and uneven
    for (const FrameSize size : sizes) {
      const Planes result = converted(d3d, picture_of(d3d, screen), {0, 0, 96, 48}, size);
      const Planes wanted = expected(averaged(screen, size.width, size.height));
      CHECK(largest_difference(result.luma, wanted.luma) <= 2);
      CHECK(largest_difference(result.chroma, wanted.chroma) <= 2);
    }
  }
}

TEST(converter_keeps_only_the_region) {
  for (const D3DContext& d3d : every_adapter()) {
    // White inside the region, red all around it.
    Bitmap screen(64, 48, {255, 0, 0});
    for (unsigned y = 9; y < 9 + 20; ++y) {
      for (unsigned x = 11; x < 11 + 32; ++x) {
        screen.at(x, y) = {255, 255, 255};
      }
    }
    for (const FrameSize size : {FrameSize{32, 20}, FrameSize{16, 10}, FrameSize{24, 14}}) {
      const Planes result = converted(d3d, picture_of(d3d, screen), {11, 9, 32, 20}, size);
      for (const std::uint8_t level : result.luma) {
        CHECK(level >= 234 && level <= 236);
      }
      for (const std::uint8_t level : result.chroma) {
        CHECK(level >= 127 && level <= 129);
      }
    }
  }
}

TEST(converter_leaves_black_what_the_picture_does_not_reach) {
  for (const D3DContext& d3d : every_adapter()) {
    // A window made smaller: only the texture's first 40 x 20 pixels are its picture.
    CapturedPicture picture = picture_of(d3d, Bitmap(64, 32, {255, 255, 255}));
    picture.content = {40, 20};
    for (const unsigned part : {1u, 2u}) {  // as it is, and at half the size
      const Planes result = converted(d3d, picture, {0, 0, 64, 32}, {64 / part, 32 / part});
      for (unsigned y = 0; y < result.height; ++y) {
        for (unsigned x = 0; x < result.width; ++x) {
          CHECK(result.y(x, y) == (x * part < 40 && y * part < 20 ? 235 : 16));
        }
      }
    }
    // A picture that ends before the region begins leaves all of it black.
    const Planes outside = converted(d3d, picture, {48, 24, 16, 8}, {16, 8});
    CHECK(std::all_of(outside.luma.begin(), outside.luma.end(), [](int level) { return level == 16; }));
  }
}

TEST(output_size_fits_its_bounds_and_keeps_the_aspect_ratio) {
  const FrameSize bounds{1920, 1080};
  const auto check = [&](FrameSize source, FrameSize wanted) {
    const FrameSize actual = fit_within(source, bounds);
    CHECK(actual.width == wanted.width && actual.height == wanted.height);
  };
  check({3840, 2160}, {1920, 1080});
  check({2560, 1440}, {1920, 1080});
  check({1920, 1080}, {1920, 1080});
  check({1280, 720}, {1280, 720});
  check({1281, 721}, {1280, 720});  // odd sizes round down to even
  check({3440, 1440}, {1920, 802});  // ultrawide: width-bound
  check({1080, 1920}, {606, 1080});  // portrait: height-bound
}

TEST(a_recording_shows_its_colours_and_says_which_they_are) {
  const Rgb colours[] = {{255, 255, 255}, {0, 0, 0},     {128, 128, 128}, {255, 0, 0},
                         {0, 255, 0},     {0, 0, 255},   {242, 191, 51},  {41, 61, 115}};
  // Shorter than 720 lines, where a player without a label takes BT.601.
  Bitmap bitmap(640, 360);
  for (unsigned y = 0; y < bitmap.height; ++y) {
    for (unsigned x = 0; x < bitmap.width; ++x) {
      bitmap.at(x, y) = colours[x / 80];
    }
  }
  const D3DContext d3d = create_d3d_context();
  const Planes wanted = expected(bitmap);
  for (const VideoInputMode mode : {VideoInputMode::gpu, VideoInputMode::cpu_software}) {
    if (mode == VideoInputMode::gpu && d3d.is_software_adapter) {
      continue;
    }
    const auto path = test_file(L"colours.mp4");
    record(d3d, mode, path, std::vector<Bitmap>(12, bitmap), every_frame(12));
    check_says_bt709(path);
    const auto shown = decoded(path);
    CHECK(!shown.empty());
    const Planes& last = shown.back().planes;
    for (unsigned patch = 0; patch < 8; ++patch) {
      const unsigned x = patch * 80 + 40;
      CHECK(std::abs(last.y(x, 180) - wanted.y(x, 180)) <= 3);
      CHECK(std::abs(last.cb(x / 2, 90) - wanted.cb(x / 2, 90)) <= 3);
      CHECK(std::abs(last.cr(x / 2, 90) - wanted.cr(x / 2, 90)) <= 3);
    }
    std::filesystem::remove(path);
  }
}

TEST(a_recording_keeps_each_picture_at_its_own_time) {
  // As a screen changes: a few pictures in a row, then nothing for a while.
  std::vector<std::int64_t> times;
  std::vector<Bitmap> pictures;
  for (const double ms : {0.0, 16.7, 35.0, 335.0, 348.0, 400.0, 460.0}) {
    times.push_back(static_cast<std::int64_t>(ms * 10'000));
    const double grey = 20.0 + 30.0 * static_cast<double>(pictures.size());
    pictures.emplace_back(640, 360, Rgb{grey, grey, grey});
  }
  const D3DContext d3d = create_d3d_context();
  for (const VideoInputMode mode : {VideoInputMode::gpu, VideoInputMode::cpu_software}) {
    if (mode == VideoInputMode::gpu && d3d.is_software_adapter) {
      continue;
    }
    const auto path = test_file(L"times.mp4");
    record(d3d, mode, path, pictures, times);
    const auto shown = decoded(path);
    CHECK(shown.size() == times.size());
    for (std::size_t index = 0; index < shown.size(); ++index) {
      CHECK(std::abs(shown[index].time_hns - times[index]) < 1'000);  // 0.1 ms: the file's own steps
      const double wanted = 16 + 219 * pictures[index].at(0, 0).g / 255;
      CHECK(std::abs(shown[index].planes.y(320, 180) - wanted) <= 3);
    }
    std::filesystem::remove(path);
  }
}

TEST(a_page_is_sharp_at_once_and_costs_nothing_while_it_stands_still) {
  const Bitmap pages[] = {small_print(640, 360, 1), small_print(640, 360, 2)};
  std::vector<Bitmap> pictures(20, pages[0]);
  pictures.insert(pictures.end(), 20, pages[1]);
  const D3DContext d3d = create_d3d_context();
  for (const VideoInputMode mode : {VideoInputMode::gpu, VideoInputMode::cpu_software}) {
    if (mode == VideoInputMode::gpu && d3d.is_software_adapter) {
      continue;
    }
    const auto path = test_file(L"pages.mp4");
    record(d3d, mode, path, pictures, every_frame(pictures.size()));
    const auto shown = decoded(path);
    const auto sizes = coded_sizes(path);
    CHECK(shown.size() == pictures.size() && sizes.size() == pictures.size());
    // An encoder that keeps to a bitrate starts each page at about 20 dB, takes
    // its time to sharpen it, and gives every still picture thousands of bytes.
    for (const std::size_t first : {0, 20}) {
      const Planes wanted = expected(pages[first / 20]);
      for (std::size_t index = first; index < first + 20; ++index) {
        CHECK(sharpness(shown[index].planes, wanted) >= (index == first ? 38 : 42));
        CHECK(index < first + 5 || sizes[index] < 200);
      }
    }
    std::filesystem::remove(path);
  }
}

TEST(a_merged_recording_still_says_its_colours) {
  const D3DContext d3d = create_d3d_context();
  const auto directory = test_file(L"merge");
  std::filesystem::remove_all(directory);
  std::filesystem::create_directory(directory);
  const Bitmap bitmap(640, 360, {200, 60, 60});
  std::string journal;
  for (int index = 0; index < 2; ++index) {
    const std::string name = segment_file_name(StreamKind::video, index);
    const auto path = directory / name;
    record(d3d, VideoInputMode::cpu_software, path, std::vector<Bitmap>(6, bitmap), every_frame(6));
    journal += "{\"record\":\"segment-closed\",\"stream\":\"video\",\"index\":" + std::to_string(index) +
               ",\"fileName\":\"" + name + "\",\"startUs\":" + std::to_string(index * 100'000) +
               ",\"durationUs\":100000,\"bytes\":" + std::to_string(std::filesystem::file_size(path)) +
               ",\"sha256\":\"" + std::string(64, 'a') + "\",\"frames\":6}\n";
  }
  {
    const winrt::file_handle file{CreateFileW((directory / L"journal.ndjson").c_str(), GENERIC_WRITE, 0,
                                              nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr)};
    DWORD written = 0;
    CHECK(WriteFile(file.get(), journal.data(), static_cast<DWORD>(journal.size()), &written, nullptr));
  }
  const auto merged = merge_session_segments(directory, false);
  CHECK(merged.video_frames == 12 && merged.segments_merged == 2);
  check_says_bt709(directory / kMergedRecordingFileName);
  std::filesystem::remove_all(directory);
}
