#include "pch.h"

#include "encode/video_segment_writer.h"

#include "encode/output_size.h"
#include "util/host_error.h"
#include "util/utf.h"

namespace usee::recorder_host {

namespace {

void check_encoding(HRESULT hr, const char* code) { check_hr(hr, ErrorCategory::encoding, code); }

winrt::com_ptr<IMFMediaType> video_type(const GUID& subtype, const VideoFormat& format) {
  winrt::com_ptr<IMFMediaType> type;
  check_encoding(MFCreateMediaType(type.put()), "encoding.media-type-failed");
  check_encoding(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video), "encoding.media-type-failed");
  check_encoding(type->SetGUID(MF_MT_SUBTYPE, subtype), "encoding.media-type-failed");
  check_encoding(type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive),
                 "encoding.media-type-failed");
  check_encoding(MFSetAttributeSize(type.get(), MF_MT_FRAME_SIZE, format.size.width,
                                    format.size.height),
                 "encoding.media-type-failed");
  check_encoding(MFSetAttributeRatio(type.get(), MF_MT_FRAME_RATE,
                                     static_cast<UINT32>(format.fps_numerator),
                                     static_cast<UINT32>(format.fps_denominator)),
                 "encoding.media-type-failed");
  check_encoding(MFSetAttributeRatio(type.get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1),
                 "encoding.media-type-failed");
  // The colours PictureConverter draws. The file repeats them; a player that is
  // told nothing takes a picture of fewer than 720 lines for BT.601 (ADR-016).
  const std::pair<GUID, UINT32> colours[] = {
      {MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709},
      {MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709},
      {MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709},
      {MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235},
  };
  for (const auto& [key, value] : colours) {
    check_encoding(type->SetUINT32(key, value), "encoding.media-type-failed");
  }
  return type;
}

// How coarsely the encoder may round, on H.264's own scale, which means the
// same to every encoder. At 18 the eye cannot tell text from the original.
constexpr UINT64 kQuantization = 18;

// What the encoder is set up with. An encoder that does not know a setting
// keeps its default.
winrt::com_ptr<IMFAttributes> encoder_settings(const VideoFormat& format) {
  winrt::com_ptr<IMFAttributes> settings;
  check_encoding(MFCreateAttributes(settings.put(), 4), "encoding.writer-failed");
  // Every picture as good as the first, whatever it takes. An encoder that
  // keeps to a bitrate shows each new page blurred, and pads a still one with
  // bytes that say nothing (ADR-016).
  check_encoding(settings->SetUINT32(CODECAPI_AVEncCommonRateControlMode,
                                     eAVEncCommonRateControlMode_Quality),
                 "encoding.writer-failed");
  check_encoding(settings->SetUINT64(CODECAPI_AVEncVideoEncodeQP, kQuantization),
                 "encoding.writer-failed");
  check_encoding(settings->SetUINT32(CODECAPI_AVEncMPVGOPSize, format.gop_frames),
                 "encoding.writer-failed");
  // No picture is coded after a later one: with such pictures the file shows
  // everything a frame late.
  check_encoding(settings->SetUINT32(CODECAPI_AVEncMPVDefaultBPictureCount, 0),
                 "encoding.writer-failed");
  return settings;
}

// Encoders ask for a bitrate, though one that keeps to a quality ignores it:
// 0.1 bits a pixel, about 12.4 Mbps at 1080p and 60 fps.
unsigned nominal_bitrate(const VideoFormat& format) {
  const double fps =
      static_cast<double>(format.fps_numerator) / static_cast<double>(format.fps_denominator);
  const double bits = static_cast<double>(format.size.width) * format.size.height * fps * 0.1;
  return static_cast<unsigned>(std::clamp(bits, 2'000'000.0, 40'000'000.0));
}

winrt::com_ptr<IMFMediaType> h264_type(const VideoFormat& format) {
  auto type = video_type(MFVideoFormat_H264, format);
  check_encoding(type->SetUINT32(MF_MT_AVG_BITRATE, nominal_bitrate(format)),
                 "encoding.media-type-failed");
  check_encoding(type->SetUINT32(MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High),
                 "encoding.media-type-failed");
  return type;
}

// The H.264 encoder of the graphics card pictures are captured on, if it has one.
winrt::com_ptr<IMFActivate> hardware_encoder(const D3DContext& d3d) {
  winrt::com_ptr<IDXGIAdapter> adapter;
  winrt::check_hresult(d3d.device.as<IDXGIDevice>()->GetAdapter(adapter.put()));
  DXGI_ADAPTER_DESC card{};
  winrt::check_hresult(adapter->GetDesc(&card));
  winrt::com_ptr<IMFAttributes> on_card;
  winrt::check_hresult(MFCreateAttributes(on_card.put(), 1));
  winrt::check_hresult(on_card->SetBlob(MFT_ENUM_ADAPTER_LUID,
                                        reinterpret_cast<const UINT8*>(&card.AdapterLuid),
                                        sizeof(card.AdapterLuid)));
  const MFT_REGISTER_TYPE_INFO h264{MFMediaType_Video, MFVideoFormat_H264};
  IMFActivate** found = nullptr;
  UINT32 count = 0;
  winrt::check_hresult(MFTEnum2(MFT_CATEGORY_VIDEO_ENCODER,
                                MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER, nullptr,
                                &h264, on_card.get(), &found, &count));
  winrt::com_ptr<IMFActivate> first;
  for (UINT32 index = 0; index < count; ++index) {
    winrt::com_ptr<IMFActivate> encoder;
    encoder.attach(found[index]);
    if (!first) {
      first = std::move(encoder);
    }
  }
  CoTaskMemFree(found);
  return first;
}

}  // namespace

bool has_hardware_encoder(const D3DContext& d3d) {
  try {
    return !d3d.is_software_adapter && hardware_encoder(d3d);
  } catch (const winrt::hresult_error&) {
    return false;
  }
}

FrameSize largest_encodable(const D3DContext& d3d, std::span<const FrameSize> sizes,
                            std::int64_t fps_numerator, std::int64_t fps_denominator) {
  if (d3d.is_software_adapter || sizes.front() == sizes.back()) {
    return sizes.back();
  }
  try {
    const auto activate = hardware_encoder(d3d);
    if (!activate) {
      return sizes.back();
    }
    winrt::com_ptr<IMFTransform> encoder;
    winrt::check_hresult(activate->ActivateObject(IID_PPV_ARGS(encoder.put())));
    winrt::com_ptr<IMFAttributes> attributes;
    winrt::check_hresult(encoder->GetAttributes(attributes.put()));
    UINT32 speed = 0;
    winrt::check_hresult(attributes->GetUINT32(MF_VIDEO_MAX_MB_PER_SEC, &speed));
    speed &= 0x0FFF'FFFF;  // the other bits are not for applications
    winrt::check_hresult(attributes->SetUINT32(MF_TRANSFORM_ASYNC_UNLOCK, TRUE));
    winrt::check_hresult(encoder->ProcessMessage(
        MFT_MESSAGE_SET_D3D_MANAGER, reinterpret_cast<ULONG_PTR>(d3d.device_manager.get())));
    const auto fits = std::find_if(sizes.begin(), sizes.end() - 1, [&](FrameSize size) {
      const auto type = h264_type({size, fps_numerator, fps_denominator});
      return keeps_up(speed, size, fps_numerator, fps_denominator) &&
             SUCCEEDED(encoder->SetOutputType(0, type.get(), 0));
    });
    encoder = nullptr;
    activate->ShutdownObject();
    return *fits;
  } catch (const winrt::hresult_error&) {
    return sizes.back();
  } catch (const HostError&) {
    return sizes.back();
  }
}

VideoSegmentWriter::VideoSegmentWriter(const std::filesystem::path& path,
                                       const VideoFormat& format, const D3DContext& d3d,
                                       VideoInputMode mode)
    : path_(path), format_(format), mode_(mode), device_(d3d.device), context_(d3d.context) {
  winrt::com_ptr<IMFAttributes> attributes;
  check_encoding(MFCreateAttributes(attributes.put(), 4), "encoding.writer-failed");
  check_encoding(attributes->SetGUID(MF_TRANSCODE_CONTAINERTYPE, MFTranscodeContainerType_MPEG4),
                 "encoding.writer-failed");
  // Its threads' turn comes before that of the programs being recorded.
  check_encoding(attributes->SetString(MF_READWRITE_MMCSS_CLASS, L"Capture"),
                 "encoding.writer-failed");
  check_encoding(attributes->SetUINT32(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS,
                                       mode == VideoInputMode::gpu ? TRUE : FALSE),
                 "encoding.writer-failed");
  if (mode == VideoInputMode::gpu) {
    check_encoding(attributes->SetUnknown(MF_SINK_WRITER_D3D_MANAGER, d3d.device_manager.get()),
                   "encoding.writer-failed");
  }

  check_hr(MFCreateSinkWriterFromURL(path.c_str(), nullptr, attributes.get(), writer_.put()),
           ErrorCategory::storage, "storage.segment-create-failed");

  check_encoding(writer_->AddStream(h264_type(format).get(), &stream_),
                 "encoding.encoder-unavailable");

  // The encoder's own format, so the sink writer adds no converter, which would
  // also squeeze the pictures into a constant frame rate.
  auto input = video_type(MFVideoFormat_NV12, format);
  check_encoding(input->SetUINT32(MF_MT_DEFAULT_STRIDE, format.size.width),
                 "encoding.media-type-failed");
  check_encoding(writer_->SetInputMediaType(stream_, input.get(), encoder_settings(format).get()),
                 "encoding.encoder-unavailable");

  check_encoding(writer_->BeginWriting(), "encoding.encoder-unavailable");
  detect_encoder();

  if (mode == VideoInputMode::cpu_software) {
    D3D11_TEXTURE2D_DESC description{};
    description.Width = format.size.width;
    description.Height = format.size.height;
    description.MipLevels = 1;
    description.ArraySize = 1;
    description.Format = DXGI_FORMAT_NV12;
    description.SampleDesc.Count = 1;
    description.Usage = D3D11_USAGE_STAGING;
    description.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    check_hr(device_->CreateTexture2D(&description, nullptr, staging_.put()),
             ErrorCategory::capture, "capture.out-of-video-memory", true);
  }
}

VideoSegmentWriter::~VideoSegmentWriter() {
  if (!finalized_ && writer_) {
    // An unfinalized writer leaves an unplayable file; the caller removes it.
    writer_ = nullptr;
  }
}

void VideoSegmentWriter::detect_encoder() {
  encoder_ = {"H.264 encoder", false, mode_ == VideoInputMode::gpu};
  const auto extended = writer_.try_as<IMFSinkWriterEx>();
  if (!extended) {
    return;
  }
  for (DWORD index = 0;; ++index) {
    GUID category{};
    winrt::com_ptr<IMFTransform> transform;
    if (FAILED(extended->GetTransformForStream(stream_, index, &category, transform.put()))) {
      break;
    }
    if (category != MFT_CATEGORY_VIDEO_ENCODER) {
      continue;
    }
    winrt::com_ptr<IMFAttributes> attributes;
    if (FAILED(transform->GetAttributes(attributes.put())) || !attributes) {
      break;
    }
    UINT32 length = 0;
    encoder_.hardware =
        SUCCEEDED(attributes->GetStringLength(MFT_ENUM_HARDWARE_URL_Attribute, &length));
    std::wstring name(256, L'\0');
    if (SUCCEEDED(attributes->GetString(MFT_FRIENDLY_NAME_Attribute, name.data(),
                                        static_cast<UINT32>(name.size()), &length))) {
      name.resize(length);
      encoder_.name = to_utf8(name);
    } else {
      encoder_.name = encoder_.hardware ? "Hardware H.264 encoder" : "Microsoft H.264 encoder";
    }
    break;
  }
}

void VideoSegmentWriter::write(IMFSample* sample, ID3D11Texture2D* texture, std::int64_t time_hns,
                               std::int64_t duration_hns, bool keyframe) {
  if (keyframe) {
    // In line behind the pictures the encoder has yet to be given. One that
    // cannot be asked has a keyframe every `gop_frames`.
    winrt::com_ptr<IMFAttributes> ask;
    check_encoding(MFCreateAttributes(ask.put(), 1), "encoding.write-failed");
    check_encoding(ask->SetUINT32(CODECAPI_AVEncVideoForceKeyFrame, TRUE), "encoding.write-failed");
    if (const auto config = writer_.try_as<IMFSinkWriterEncoderConfig>()) {
      config->PlaceEncodingParameters(stream_, ask.get());
    }
  }
  if (mode_ == VideoInputMode::cpu_software) {
    write_cpu(texture, time_hns, duration_hns);
    return;
  }
  check_encoding(sample->SetSampleTime(time_hns), "encoding.write-failed");
  check_encoding(sample->SetSampleDuration(duration_hns), "encoding.write-failed");
  check_encoding(writer_->WriteSample(stream_, sample), "encoding.write-failed");
}

void VideoSegmentWriter::write_cpu(ID3D11Texture2D* texture, std::int64_t time_hns,
                                   std::int64_t duration_hns) {
  context_->CopyResource(staging_.get(), texture);
  D3D11_MAPPED_SUBRESOURCE mapped{};
  check_hr(context_->Map(staging_.get(), 0, D3D11_MAP_READ, 0, &mapped), ErrorCategory::capture,
           "capture.readback-failed");

  // The luma rows, then the chroma rows, which are half as many.
  const DWORD row_bytes = format_.size.width;
  const DWORD rows = format_.size.height * 3 / 2;
  const DWORD total_bytes = row_bytes * rows;
  winrt::com_ptr<IMFMediaBuffer> buffer;
  HRESULT hr = MFCreateMemoryBuffer(total_bytes, buffer.put());
  BYTE* destination = nullptr;
  if (SUCCEEDED(hr)) {
    hr = buffer->Lock(&destination, nullptr, nullptr);
  }
  if (SUCCEEDED(hr)) {
    hr = MFCopyImage(destination, static_cast<LONG>(row_bytes),
                     static_cast<const BYTE*>(mapped.pData), static_cast<LONG>(mapped.RowPitch),
                     row_bytes, rows);
    buffer->Unlock();
  }
  context_->Unmap(staging_.get(), 0);
  check_encoding(hr, "encoding.write-failed");
  check_encoding(buffer->SetCurrentLength(total_bytes), "encoding.write-failed");

  winrt::com_ptr<IMFSample> cpu_sample;
  check_encoding(MFCreateSample(cpu_sample.put()), "encoding.write-failed");
  check_encoding(cpu_sample->AddBuffer(buffer.get()), "encoding.write-failed");
  check_encoding(cpu_sample->SetSampleTime(time_hns), "encoding.write-failed");
  check_encoding(cpu_sample->SetSampleDuration(duration_hns), "encoding.write-failed");
  check_encoding(writer_->WriteSample(stream_, cpu_sample.get()), "encoding.write-failed");
}

void VideoSegmentWriter::finalize() {
  if (finalized_) {
    return;
  }
  finalized_ = true;
  check_hr(writer_->Finalize(), ErrorCategory::storage, "storage.segment-finalize-failed");
  writer_ = nullptr;
}

}  // namespace usee::recorder_host
