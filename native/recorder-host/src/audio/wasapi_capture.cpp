#include "pch.h"

// Define (not just declare) PKEY_Device_FriendlyName in this translation unit.
#include <initguid.h>
#include <propkeydef.h>
#include <functiondiscoverykeys_devpkey.h>

#include "audio/wasapi_capture.h"

#include "capture/displays.h"
#include "util/utf.h"

namespace usee::recorder_host {

namespace {

void check_audio(HRESULT hr, const char* code, bool retryable = true) {
  check_hr(hr, ErrorCategory::audio, code, retryable);
}

winrt::com_ptr<IMMDeviceEnumerator> device_enumerator(const char* code) {
  winrt::com_ptr<IMMDeviceEnumerator> enumerator;
  check_audio(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                               __uuidof(IMMDeviceEnumerator), enumerator.put_void()),
              code);
  return enumerator;
}

std::wstring device_id(IMMDevice* device) {
  LPWSTR raw = nullptr;
  if (FAILED(device->GetId(&raw)) || raw == nullptr) {
    return {};
  }
  std::wstring id{raw};
  CoTaskMemFree(raw);
  return id;
}

std::string friendly_name(IMMDevice* device) {
  winrt::com_ptr<IPropertyStore> properties;
  if (FAILED(device->OpenPropertyStore(STGM_READ, properties.put()))) {
    return "Microphone";
  }
  PROPVARIANT value;
  PropVariantInit(&value);
  std::string name = "Microphone";
  if (SUCCEEDED(properties->GetValue(PKEY_Device_FriendlyName, &value)) &&
      value.vt == VT_LPWSTR && value.pwszVal != nullptr) {
    name = to_utf8(value.pwszVal);
  }
  PropVariantClear(&value);
  return name;
}

WAVEFORMATEX pcm_format() {
  WAVEFORMATEX format{};
  format.wFormatTag = WAVE_FORMAT_PCM;
  format.nChannels = kAudioChannels;
  format.nSamplesPerSec = kAudioSampleRate;
  format.wBitsPerSample = 16;
  format.nBlockAlign = static_cast<WORD>(format.nChannels * format.wBitsPerSample / 8);
  format.nAvgBytesPerSec = format.nSamplesPerSec * format.nBlockAlign;
  return format;
}

}  // namespace

std::vector<AudioInputInfo> enumerate_audio_inputs() {
  const auto enumerator = device_enumerator("audio.enumeration-failed");
  std::wstring default_id;
  winrt::com_ptr<IMMDevice> default_device;
  if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eCapture, eConsole, default_device.put()))) {
    default_id = device_id(default_device.get());
  }

  winrt::com_ptr<IMMDeviceCollection> collection;
  check_audio(enumerator->EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, collection.put()),
              "audio.enumeration-failed");
  UINT count = 0;
  check_audio(collection->GetCount(&count), "audio.enumeration-failed");

  std::vector<AudioInputInfo> inputs;
  for (UINT index = 0; index < count; ++index) {
    winrt::com_ptr<IMMDevice> device;
    if (FAILED(collection->Item(index, device.put()))) {
      continue;
    }
    AudioInputInfo info;
    info.endpoint_id = device_id(device.get());
    if (info.endpoint_id.empty()) {
      continue;
    }
    info.id = stable_id("audio", info.endpoint_id);
    info.name = friendly_name(device.get());
    info.is_default = info.endpoint_id == default_id;
    inputs.push_back(std::move(info));
  }
  return inputs;
}

std::unique_ptr<WasapiCapture> WasapiCapture::microphone(const std::wstring& endpoint_id,
                                                         AudioPacketCallback on_packet,
                                                         AudioLostCallback on_lost) {
  constexpr Codes codes{"audio.device-unavailable", "audio.format-unsupported", "audio.device-lost"};
  const auto enumerator = device_enumerator("audio.enumeration-failed");
  winrt::com_ptr<IMMDevice> device;
  check_audio(enumerator->GetDevice(endpoint_id.c_str(), device.put()), codes.unavailable);
  return std::unique_ptr<WasapiCapture>(
      new WasapiCapture(device.get(), false, codes, std::move(on_packet), std::move(on_lost)));
}

std::unique_ptr<WasapiCapture> WasapiCapture::system_audio(AudioPacketCallback on_packet,
                                                           AudioLostCallback on_lost) {
  constexpr Codes codes{"audio.system-unavailable", "audio.system-unavailable", "audio.system-lost"};
  const auto enumerator = device_enumerator(codes.unavailable);
  winrt::com_ptr<IMMDevice> device;
  // No playback device at all is reported as an error, not an empty endpoint.
  check_audio(enumerator->GetDefaultAudioEndpoint(eRender, eConsole, device.put()),
              codes.unavailable);
  return std::unique_ptr<WasapiCapture>(
      new WasapiCapture(device.get(), true, codes, std::move(on_packet), std::move(on_lost)));
}

WasapiCapture::WasapiCapture(IMMDevice* device, bool loopback, Codes codes,
                             AudioPacketCallback on_packet, AudioLostCallback on_lost)
    : codes_(codes), on_packet_(std::move(on_packet)), on_lost_(std::move(on_lost)) {
  check_audio(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, client_.put_void()),
              codes_.unavailable);

  // Loopback reads the playback device's mix; Windows converts either to 48 kHz
  // stereo 16-bit. Event-driven loopback works since Windows 10 1703.
  const WAVEFORMATEX format = pcm_format();
  constexpr REFERENCE_TIME kBufferHns = 2'000'000;  // 200 ms
  DWORD flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
  if (loopback) {
    flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
  }
  check_audio(client_->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, kBufferHns, 0, &format, nullptr),
              codes_.format, loopback);

  ready_event_.attach(CreateEventW(nullptr, FALSE, FALSE, nullptr));
  if (!ready_event_) {
    check_audio(HRESULT_FROM_WIN32(GetLastError()), codes_.unavailable);
  }
  check_audio(client_->SetEventHandle(ready_event_.get()), codes_.unavailable);
  check_audio(client_->GetService(__uuidof(IAudioCaptureClient), capture_.put_void()),
              codes_.unavailable);
}

WasapiCapture::~WasapiCapture() { stop(); }

void WasapiCapture::start() {
  check_audio(client_->Start(), codes_.unavailable);
  running_ = true;
  thread_ = std::thread([this] { run(); });
}

void WasapiCapture::stop() noexcept {
  running_ = false;
  if (thread_.joinable()) {
    thread_.join();
  }
  if (client_) {
    client_->Stop();
  }
}

void WasapiCapture::run() {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  DWORD task_index = 0;
  const HANDLE task = AvSetMmThreadCharacteristicsW(L"Audio", &task_index);
  std::vector<std::int16_t> silence;

  try {
    while (running_) {
      // Loopback signals nothing while nothing plays; the wait just times out.
      if (WaitForSingleObject(ready_event_.get(), 200) != WAIT_OBJECT_0) {
        continue;
      }
      UINT32 frames_available = 0;
      check_audio(capture_->GetNextPacketSize(&frames_available), codes_.lost);
      while (frames_available > 0) {
        BYTE* data = nullptr;
        UINT32 frames = 0;
        DWORD flags = 0;
        UINT64 device_position = 0;
        UINT64 qpc_position = 0;
        check_audio(capture_->GetBuffer(&data, &frames, &flags, &device_position, &qpc_position),
                    codes_.lost);

        const std::int16_t* samples = reinterpret_cast<const std::int16_t*>(data);
        if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0) {
          silence.assign(static_cast<size_t>(frames) * kAudioChannels, 0);
          samples = silence.data();
        }
        on_packet_(samples, frames, static_cast<std::int64_t>(qpc_position),
                   (flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY) != 0);

        check_audio(capture_->ReleaseBuffer(frames), codes_.lost);
        check_audio(capture_->GetNextPacketSize(&frames_available), codes_.lost);
      }
    }
  } catch (const HostError& error) {
    running_ = false;
    if (on_lost_) {
      on_lost_(error);
    }
  }

  if (task != nullptr) {
    AvRevertMmThreadCharacteristics(task);
  }
  CoUninitialize();
}

}  // namespace usee::recorder_host
