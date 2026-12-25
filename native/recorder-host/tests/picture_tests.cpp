#include "pch.h"

#include <cmath>
#include <cstring>

#include "capture/all_displays.h"
#include "capture/d3d_context.h"
#include "capture/standing_picture.h"
#include "encode/output_size.h"
#include "encode/picture_converter.h"
#include "encode/sample_pool.h"
#include "encode/video_segment_writer.h"
#include "media/segment_merger.h"
#include "pictures.h"
#include "session/media_clock.h"
#include "test_harness.h"

using namespace test;
using namespace usee::recorder_host;

namespace {

// Every pixel its own colour, so a wrong place or weight shows; the same each run.
Bitmap noise(unsigned width, unsigned height, std::uint32_t seed = 7) {
  Bitmap bitmap(width, height);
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

// Every adapter, a graphics card whose shaders can draw a plane but not write
// one, and one that can on a computer that has no graphics card at all.
std::vector<D3DContext> every_card() {
  std::vector<D3DContext> cards = every_adapter();
  cards.push_back(cards.back());
  cards.back().is_software_adapter = false;
  CHECK(create_nv12_texture(cards.back().device.get(), {64, 36}, true).written_luma);
  D3DContext older;
  older.is_software_adapter = cards.front().is_software_adapter;
  constexpr D3D_FEATURE_LEVEL kLevel = D3D_FEATURE_LEVEL_10_1;
  winrt::check_hresult(D3D11CreateDevice(
      nullptr, older.is_software_adapter ? D3D_DRIVER_TYPE_WARP : D3D_DRIVER_TYPE_HARDWARE, nullptr,
      D3D11_CREATE_DEVICE_BGRA_SUPPORT, &kLevel, 1, D3D11_SDK_VERSION, older.device.put(), nullptr,
      older.context.put()));
  older.context.as<ID3D11Multithread>()->SetMultithreadProtected(TRUE);
  CHECK(!create_nv12_texture(older.device.get(), {64, 36}, true).written_luma);
  cards.push_back(std::move(older));
  return cards;
}

Planes converted(const D3DContext& d3d, const CapturedPicture& picture, FrameRegion kept,
                 FrameSize output) {
  PictureConverter converter(d3d, kept, output);
  const Nv12Texture target = create_nv12_texture(d3d.device.get(), output);
  converter.convert(picture, {{kept}}, target);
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

// The times of `count` pictures, one a frame.
std::vector<std::int64_t> every_frame(std::size_t count) {
  std::vector<std::int64_t> times;
  for (std::size_t index = 0; index < count; ++index) {
    times.push_back(frame_time_hns(static_cast<std::int64_t>(index), 60, 1));
  }
  return times;
}

// Records `pictures`, one at each of `times_hns`, the last one for a frame.
// Number `keyframe` is asked to be one.
void record(const D3DContext& d3d, VideoInputMode mode, const std::filesystem::path& path,
            const std::vector<Bitmap>& pictures, const std::vector<std::int64_t>& times_hns,
            std::size_t keyframe = 0) {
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
    converter.convert(picture_of(d3d, pictures[index]), {{{0, 0, format.size.width, format.size.height}}},
                      *lease->target);
    writer.write(lease->sample.get(), lease->target->texture.get(), times_hns[index],
                 kHnsPerSecond / 60, index == keyframe);
  }
  writer.finalize();
}

// Each picture as the file has it.
struct Coded {
  DWORD bytes = 0;
  bool keyframe = false;
};

std::vector<Coded> coded(const std::filesystem::path& path) {
  winrt::com_ptr<IMFSourceReader> reader;
  winrt::check_hresult(MFCreateSourceReaderFromURL(path.c_str(), nullptr, reader.put()));
  std::vector<Coded> pictures;
  for (;;) {
    DWORD flags = 0;
    winrt::com_ptr<IMFSample> sample;
    winrt::check_hresult(reader->ReadSample(kVideoStream, 0, nullptr, &flags, nullptr, sample.put()));
    if ((flags & MF_SOURCE_READERF_ENDOFSTREAM) != 0) {
      return pictures;
    }
    if (sample) {
      Coded& picture = pictures.emplace_back();
      winrt::check_hresult(sample->GetTotalLength(&picture.bytes));
      picture.keyframe = MFGetAttributeUINT32(sample.get(), MFSampleExtension_CleanPoint, FALSE) != FALSE;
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
  for (const D3DContext& d3d : every_card()) {
    const Bitmap bitmap = noise(64, 36);
    const Planes result = converted(d3d, bitmap);
    const Planes wanted = expected(bitmap);
    CHECK(largest_difference(result.luma, wanted.luma) <= 1);
    CHECK(largest_difference(result.chroma, wanted.chroma) <= 1);
  }
}

TEST(converter_keeps_the_greys_of_cleartype_text) {
  for (const D3DContext& d3d : every_card()) {
    const Planes result = converted(d3d, cleartype(140, 32));
    // The coloured edges of a stem cancel out, whichever column it starts on.
    // Reading every second pixel, as the driver does, leaves 50 levels and more.
    for (const std::uint8_t level : result.chroma) {
      CHECK(std::abs(int{level} - 128) <= 22);
    }
  }
}

TEST(converter_averages_a_larger_screen) {
  for (const D3DContext& d3d : every_card()) {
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
  for (const D3DContext& d3d : every_card()) {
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
  for (const D3DContext& d3d : every_card()) {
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

namespace {

// `bitmap` with the pixels of `other` in `parts`.
Bitmap changed(Bitmap bitmap, const Bitmap& other, const std::vector<FrameRegion>& parts) {
  for (const FrameRegion& part : parts) {
    for (unsigned y = part.y; y < part.y + part.height; ++y) {
      for (unsigned x = part.x; x < part.x + part.width; ++x) {
        bitmap.at(x, y) = other.nearest(x, y);
      }
    }
  }
  return bitmap;
}

bool same(const Planes& a, const Planes& b) { return a.luma == b.luma && a.chroma == b.chroma; }

// What a display shows that has this place in `desktop`, black where that ends.
Bitmap shown_at(const Bitmap& desktop, const FrameRegion& place) {
  Bitmap shown(place.width, place.height);
  for (unsigned y = 0; y < place.height && place.y + y < desktop.height; ++y) {
    for (unsigned x = 0; x < place.width && place.x + x < desktop.width; ++x) {
      shown.at(x, y) = desktop.nearest(place.x + x, place.y + y);
    }
  }
  return shown;
}

// A display whose pictures the test hands over.
struct GivenDisplay final : FrameSource {
  explicit GivenDisplay(PictureCallback on_picture) : give(std::move(on_picture)) {}
  FrameSize size() const override { return {}; }
  void start() override { ++started; }
  void refresh() noexcept override { ++refreshed; }
  void stop() noexcept override { ++stopped; }

  PictureCallback give;
  int started = 0;
  int refreshed = 0;
  int stopped = 0;
};

// Two of them, the left one lower, smaller and at negative coordinates: a
// desktop of 96 x 48 pixels, black above and below that display.
struct Desk {
  explicit Desk(const D3DContext& d3d)
      : all(d3d, {display({-40, 7, 0, 39}), display({0, 0, 56, 48})},
            [this](const DisplayInfo& info, PictureCallback on_picture) {
              auto source = std::make_unique<GivenDisplay>(std::move(on_picture));
              (info.bounds.left < 0 ? left : right) = source.get();
              return source;
            },
            [this](const CapturedPicture& picture) { given.push_back(picture); }) {}

  static DisplayInfo display(const RECT& bounds) {
    DisplayInfo info;
    info.bounds = bounds;
    return info;
  }

  static constexpr FrameRegion kLeft{0, 7, 40, 32};
  static constexpr FrameRegion kRight{40, 0, 56, 48};

  GivenDisplay* left = nullptr;
  GivenDisplay* right = nullptr;
  std::vector<CapturedPicture> given;
  AllDisplays all;
};

}  // namespace

TEST(converter_draws_what_changed_as_if_it_drew_all_of_it) {
  struct Case {
    FrameRegion kept;
    FrameSize output;
  };
  // As it is, at 2:1, 3:2, 4:3 and uneven; and a region of it.
  const Case cases[] = {{{0, 0, 96, 48}, {96, 48}}, {{0, 0, 96, 48}, {48, 24}}, {{0, 0, 96, 48}, {64, 32}},
                        {{0, 0, 96, 48}, {72, 36}}, {{0, 0, 96, 48}, {38, 18}}, {{11, 9, 64, 32}, {64, 32}},
                        {{11, 9, 64, 32}, {42, 20}}};
  const std::vector<FrameRegion> changes[] = {
      {{20, 12, 1, 1}}, {{13, 11, 5, 3}}, {{40, 20, 17, 9}, {12, 30, 2, 8}}, {{11, 9, 64, 32}}, {{74, 40, 1, 1}}};
  for (const D3DContext& d3d : every_card()) {
    for (const Case& each : cases) {
      PictureConverter converter(d3d, each.kept, each.output);
      const Nv12Texture target = create_nv12_texture(d3d.device.get(), each.output);
      Bitmap screen = noise(96, 48);
      converter.convert(picture_of(d3d, screen), {{each.kept}}, target);
      std::uint32_t seed = 100;
      for (const std::vector<FrameRegion>& parts : changes) {
        screen = changed(screen, noise(96, 48, ++seed), parts);
        converter.convert(picture_of(d3d, screen), parts, target);
        CHECK(same(read_back(d3d, target.texture.get()),
                   converted(d3d, picture_of(d3d, screen), each.kept, each.output)));
      }
      // With nothing changed it is the same picture again, in another texture.
      const Nv12Texture other = create_nv12_texture(d3d.device.get(), each.output);
      converter.convert(picture_of(d3d, screen), {}, other);
      CHECK(same(read_back(d3d, other.texture.get()), read_back(d3d, target.texture.get())));
    }
  }
}

TEST(converter_leaves_alone_what_did_not_change) {
  for (const D3DContext& d3d : every_card()) {
    for (const FrameSize size : {FrameSize{96, 48}, FrameSize{48, 24}}) {
      PictureConverter converter(d3d, {0, 0, 96, 48}, size);
      const Nv12Texture target = create_nv12_texture(d3d.device.get(), size);
      converter.convert(picture_of(d3d, Bitmap(96, 48)), {{{0, 0, 96, 48}}}, target);
      // All of it is white now, and the converter is told of a corner.
      converter.convert(picture_of(d3d, Bitmap(96, 48, {255, 255, 255})), {{{0, 0, 16, 16}}}, target);
      const Planes result = read_back(d3d, target.texture.get());
      const unsigned part = 96 / size.width;
      for (unsigned y = 0; y < size.height; ++y) {
        for (unsigned x = 0; x < size.width; ++x) {
          const bool told = x * part < 16 && y * part < 16;
          const bool beside = x < 16 / part + 6 && y < 16 / part + 6;  // drawn along with it
          CHECK(told ? result.y(x, y) == 235 : beside || result.y(x, y) == 16);
        }
      }
    }
  }
}

TEST(a_standing_picture_is_put_together_from_the_parts_that_change) {
  const FrameRegion whole{0, 0, 96, 48};
  const FrameRegion region{11, 9, 64, 32};
  // Few pixels, then nearly all of them, in one part, in several and in some that overlap.
  const std::vector<FrameRegion> changes[] = {{{20, 12, 7, 5}},
                                              {{0, 4, 96, 40}},
                                              {{30, 10, 20, 20}, {45, 25, 20, 10}, {0, 0, 3, 3}},
                                              {{0, 0, 60, 48}, {50, 0, 46, 30}},
                                              {{90, 44, 6, 4}, {14, 12, 1, 1}},
                                              {{0, 0, 95, 48}}};
  for (const D3DContext& d3d : every_adapter()) {
    for (const FrameRegion& kept : {whole, region}) {
      StandingPicture standing(d3d, kept);
      CHECK(!standing.picture());
      Bitmap screen = noise(96, 48);
      CHECK(standing.update(picture_of(d3d, screen)));
      CHECK((standing.take_changes() == std::vector{kept}));
      std::uint32_t seed = 200;
      for (const std::vector<FrameRegion>& parts : changes) {
        screen = changed(screen, noise(96, 48, ++seed), parts);
        CapturedPicture picture = picture_in_parts(d3d, screen, parts);
        picture.time_hns = seed;
        CHECK(standing.update(picture));
        CHECK(standing.picture()->time_hns == seed && !standing.picture()->changed);
        CHECK(!standing.take_changes().empty() && standing.take_changes().empty());
        const FrameSize size{kept.width, kept.height};
        CHECK(same(converted(d3d, *standing.picture(), kept, size),
                   converted(d3d, picture_of(d3d, screen), kept, size)));
      }
    }
  }
}

TEST(a_standing_picture_says_when_nothing_that_is_kept_changed) {
  const D3DContext d3d = create_d3d_context();
  StandingPicture standing(d3d, {32, 16, 32, 16});
  const Bitmap screen = noise(96, 48);
  // Part of a picture nobody has seen the rest of.
  CHECK(!standing.update(picture_in_parts(d3d, screen, {{32, 16, 32, 16}})));
  CHECK(!standing.picture());
  CHECK(standing.update(picture_of(d3d, screen)));
  standing.take_changes();
  for (const std::vector<FrameRegion>& parts :
       {std::vector<FrameRegion>{}, {{0, 0, 32, 48}}, {{0, 0, 96, 16}, {64, 0, 32, 48}}}) {
    CapturedPicture picture = picture_in_parts(d3d, noise(96, 48, 9), parts);
    picture.time_hns = 5;
    CHECK(!standing.update(picture));
    CHECK(standing.picture()->time_hns == 0 && standing.take_changes().empty());
  }
}

TEST(a_standing_picture_holds_a_texture_of_the_source_only_while_that_is_all_of_it) {
  const D3DContext d3d = create_d3d_context();
  StandingPicture standing(d3d, {0, 0, 96, 48});
  std::vector<std::shared_ptr<void>> leases;
  const auto held = [&] {
    return std::ranges::count_if(leases, [](const auto& lease) { return lease.use_count() > 1; });
  };
  const auto update = [&](CapturedPicture picture) {
    picture.lease = leases.emplace_back(std::make_shared<int>(0));
    standing.update(picture);
    return standing.picture()->texture;
  };
  const Bitmap screen = noise(96, 48);
  // A whole picture stands as it came, without being copied.
  update(picture_of(d3d, screen));
  CHECK(leases[0].use_count() == 2 && held() == 1);
  // From the first part on the picture is one of the host's own, always the same.
  const auto own = update(picture_in_parts(d3d, screen, {{0, 0, 40, 40}}));
  CHECK(held() == 0);
  CHECK(update(picture_in_parts(d3d, screen, {{0, 0, 96, 40}})) == own && held() == 0);
  update(picture_of(d3d, screen));
  CHECK(leases[3].use_count() == 2 && held() == 1);
  CHECK(update(picture_in_parts(d3d, screen, {{5, 5, 1, 1}})) == own && held() == 0);
}

TEST(a_standing_picture_puts_the_picture_of_a_display_in_its_place) {
  const FrameRegion place{50, 6, 40, 36};
  for (const D3DContext& d3d : every_adapter()) {
    for (const FrameRegion& kept : {FrameRegion{0, 0, 96, 48}, FrameRegion{11, 9, 64, 32}}) {
      StandingPicture standing(d3d, kept);
      Bitmap desktop = noise(96, 48);
      CapturedPicture first = picture_of(d3d, desktop);
      first.time_hns = 50;
      CHECK(standing.update(first));
      const auto shows = [&](const Bitmap& wanted) {
        const FrameSize size{kept.width, kept.height};
        return same(converted(d3d, *standing.picture(), kept, size),
                    converted(d3d, picture_of(d3d, wanted), kept, size));
      };
      standing.take_changes();
      // All that the display shows, which is a part of the desktop.
      const Bitmap all = noise(96, 48, 300);
      CapturedPicture picture = picture_of(d3d, shown_at(all, place));
      picture.place = {place.x, place.y};
      picture.time_hns = 60;
      desktop = changed(desktop, all, {place});
      CHECK(standing.update(picture) && shows(desktop));
      CHECK(standing.picture()->time_hns == 60 && !standing.picture()->place);
      CHECK(standing.take_changes().size() == 1);
      // Two parts of it. The other display may have shown its picture later than this one.
      const Bitmap parts = noise(96, 48, 301);
      picture = picture_in_parts(d3d, shown_at(parts, place), {{0, 3, 12, 9}, {20, 30, 20, 6}});
      picture.place = {place.x, place.y};
      picture.time_hns = 55;
      desktop = changed(desktop, parts, {{50, 9, 12, 9}, {70, 36, 20, 6}});
      CHECK(standing.update(picture) && shows(desktop));
      CHECK(standing.picture()->time_hns == 60);
      // A display's own texture never stands for the whole, nor is the first one written into.
      CHECK(standing.picture()->texture != picture.texture && standing.picture()->texture != first.texture);
    }
  }
}

TEST(all_displays_make_one_picture_each_where_windows_has_it) {
  for (const D3DContext& d3d : every_adapter()) {
    Desk desk(d3d);
    CHECK((desk.all.size() == FrameSize{96, 48}));
    desk.all.start();
    desk.all.refresh();
    for (const GivenDisplay* display : {desk.left, desk.right}) {
      CHECK(display->started == 1 && display->refreshed == 1);
    }

    // No picture until each display has given one, however often the other has.
    Bitmap desktop = noise(96, 48);
    desk.right->give(picture_of(d3d, noise(56, 48, 400)));
    desk.right->give(picture_of(d3d, shown_at(desktop, Desk::kRight)));
    CHECK(desk.given.empty());
    desk.left->give(picture_of(d3d, shown_at(desktop, Desk::kLeft)));
    CHECK(desk.given.size() == 1 && !desk.given[0].changed && !desk.given[0].place);
    CHECK((desk.given[0].content == FrameSize{96, 48}));
    desktop = changed(desktop, Bitmap(96, 48), {{0, 0, 40, 7}, {0, 39, 40, 9}});
    const FrameRegion whole{0, 0, 96, 48};
    CHECK(same(converted(d3d, desk.given[0], whole, {96, 48}), converted(d3d, desktop)));

    // From then on, what each display shows goes where it is.
    StandingPicture standing(d3d, whole);
    standing.update(desk.given[0]);
    const Bitmap next = noise(96, 48, 401);
    desk.left->give(picture_in_parts(d3d, shown_at(next, Desk::kLeft), {{5, 6, 7, 8}}));
    desk.right->give(picture_of(d3d, shown_at(next, Desk::kRight)));
    CHECK(desk.given.size() == 3);
    standing.update(desk.given[1]);
    standing.update(desk.given[2]);
    desktop = changed(desktop, next, {{5, 13, 7, 8}, Desk::kRight});
    CHECK(same(converted(d3d, *standing.picture(), whole, {96, 48}), converted(d3d, desktop)));
    desk.all.stop();
    CHECK(desk.left->stopped == 1 && desk.right->stopped == 1);
  }
}

TEST(a_display_given_another_resolution_keeps_its_place_among_all_displays) {
  const D3DContext d3d = create_d3d_context();
  Desk desk(d3d);
  Bitmap desktop = noise(96, 48);
  StandingPicture standing(d3d, {0, 0, 96, 48});
  desk.left->give(picture_of(d3d, shown_at(desktop, Desk::kLeft)));
  desk.right->give(picture_of(d3d, shown_at(desktop, Desk::kRight)));
  desktop = changed(desktop, Bitmap(96, 48), {{0, 0, 40, 7}, {0, 39, 40, 9}});
  const auto shows = [&](const Bitmap& wanted) {
    while (!desk.given.empty()) {
      standing.update(desk.given.front());
      desk.given.erase(desk.given.begin());
    }
    return same(converted(d3d, *standing.picture(), {0, 0, 96, 48}, {96, 48}), converted(d3d, wanted));
  };
  CHECK(shows(desktop));
  // Smaller: black around what it still shows, and a part of that is still a part.
  Bitmap next = noise(96, 48, 500);
  desk.left->give(picture_of(d3d, shown_at(next, {0, 7, 24, 18})));
  CHECK(desk.given.size() == 1);
  desktop = changed(changed(desktop, Bitmap(96, 48), {Desk::kLeft}), next, {{0, 7, 24, 18}});
  CHECK(shows(desktop));
  next = noise(96, 48, 501);
  desk.left->give(picture_in_parts(d3d, shown_at(next, {0, 7, 24, 18}), {{1, 2, 3, 4}}));
  desktop = changed(desktop, next, {{1, 9, 3, 4}});
  CHECK(shows(desktop));
  // Larger: cut off where the other display begins.
  next = noise(96, 48, 502);
  desk.left->give(picture_of(d3d, shown_at(next, {0, 7, 60, 41})));
  desktop = changed(desktop, next, {Desk::kLeft});
  CHECK(shows(desktop));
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

TEST(a_recording_is_as_large_as_its_source_or_the_next_smaller_size) {
  const auto check = [](FrameSize source, std::array<FrameSize, 3> wanted) {
    CHECK(recording_sizes(source) == wanted);
  };
  check({3840, 2160}, {{{3840, 2160}, {2560, 1440}, {1920, 1080}}});
  check({5120, 2880}, {{{3840, 2160}, {2560, 1440}, {1920, 1080}}});
  check({2560, 1440}, {{{2560, 1440}, {2560, 1440}, {1920, 1080}}});
  check({1281, 721}, {{{1280, 720}, {1280, 720}, {1280, 720}}});
  // A picture that stands has as many pixels as one that lies.
  check({2160, 3840}, {{{2160, 3840}, {1440, 2560}, {1080, 1920}}});
  check({1080, 1920}, {{{1080, 1920}, {1080, 1920}, {1080, 1920}}});
}

TEST(a_recording_much_wider_than_a_screen_has_as_many_pixels_as_one) {
  const auto check = [](FrameSize source, std::array<FrameSize, 3> wanted) {
    CHECK(recording_sizes(source) == wanted);
  };
  // Two displays of 1080p, two of 4K and three of 1080p side by side, and two of them on top of each other.
  check({3840, 1080}, {{{3840, 1080}, {3620, 1018}, {2714, 764}}});
  check({7680, 2160}, {{{3840, 1080}, {3620, 1018}, {2714, 764}}});
  check({5760, 1080}, {{{3840, 720}, {3840, 720}, {3326, 624}}});
  check({1080, 3840}, {{{1080, 3840}, {1018, 3620}, {764, 2714}}});
  check({2241, 721}, {{{2240, 720}, {2240, 720}, {2240, 720}}});
  // An ultrawide display is a screen like any other.
  check({3440, 1440}, {{{3440, 1440}, {2560, 1070}, {1920, 802}}});
  check({3840, 1600}, {{{3840, 1600}, {2560, 1066}, {1920, 800}}});
}

TEST(an_encoder_keeps_up_with_half_the_macroblocks_it_says) {
  constexpr std::uint64_t kSpeed = 972'000;  // what a Radeon Vega 3 says
  CHECK(!keeps_up(kSpeed, {3840, 2160}, 30, 1));
  CHECK(!keeps_up(kSpeed, {2560, 1440}, 60, 1));
  CHECK(keeps_up(kSpeed, {2560, 1440}, 30, 1));
  CHECK(!keeps_up(0, {1920, 1080}, 60, 1));  // one that does not say
  // 1080 lines take 68 rows of macroblocks, the last half empty.
  constexpr std::uint64_t kNeeded = std::uint64_t{120} * 68 * 60 * 2;
  CHECK(keeps_up(kNeeded, {1920, 1080}, 60, 1));
  CHECK(!keeps_up(kNeeded - 1, {1920, 1080}, 60, 1));
  CHECK(!keeps_up(kNeeded, {1920, 1080}, 60'001, 1'000));
}

TEST(a_recording_larger_than_1080p_is_left_to_the_graphics_card) {
  const auto sizes = recording_sizes({3840, 2160});
  CHECK(largest_encodable(create_d3d_context(true), sizes, 60, 1) == sizes.back());
  const D3DContext d3d = create_d3d_context();
  for (const int fps : {30, 60}) {
    const FrameSize size = largest_encodable(d3d, sizes, fps, 1);
    CHECK(std::find(sizes.begin(), sizes.end(), size) != sizes.end());
    if (size != sizes.back()) {
      // The writer gets the encoder that was asked.
      const auto path = test_file(L"large.mp4");
      CHECK(VideoSegmentWriter(path, {size, fps, 1}, d3d, VideoInputMode::gpu).encoder().hardware);
      std::filesystem::remove(path);
    }
  }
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

TEST(a_recording_has_a_keyframe_where_one_is_asked_for) {
  const std::vector<Bitmap> pictures(8, Bitmap(640, 360, {90, 120, 60}));
  const D3DContext d3d = create_d3d_context();
  for (const VideoInputMode mode : {VideoInputMode::gpu, VideoInputMode::cpu_software}) {
    if (mode == VideoInputMode::gpu && d3d.is_software_adapter) {
      continue;
    }
    const auto path = test_file(L"keyframe.mp4");
    record(d3d, mode, path, pictures, every_frame(pictures.size()), 5);
    const auto in_file = coded(path);
    CHECK(in_file.size() == pictures.size());
    for (std::size_t index = 0; index < in_file.size(); ++index) {
      CHECK(in_file[index].keyframe == (index == 0 || index == 5));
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
    const auto in_file = coded(path);
    CHECK(shown.size() == pictures.size() && in_file.size() == pictures.size());
    // An encoder that keeps to a bitrate starts each page at about 20 dB, takes
    // its time to sharpen it, and gives every still picture thousands of bytes.
    for (const std::size_t first : {0, 20}) {
      const Planes wanted = expected(pages[first / 20]);
      for (std::size_t index = first; index < first + 20; ++index) {
        CHECK(sharpness(shown[index].planes, wanted) >= (index == first ? 38 : 42));
        CHECK(index < first + 5 || in_file[index].bytes < 200);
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
