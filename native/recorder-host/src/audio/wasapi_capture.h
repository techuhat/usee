#pragma once

#include <atomic>
#include <memory>
#include <string>
#include <thread>
#include <vector>

#include "audio/audio_source.h"

namespace usee::recorder_host {

struct AudioInputInfo {
  // "audio-<8 hex>", derived from the endpoint ID, which stays in the host.
  std::string id;
  // Friendly name for the device picker. Never logged (docs/logging.md).
  std::string name;
  bool is_default = false;
  std::wstring endpoint_id;
};

std::vector<AudioInputInfo> enumerate_audio_inputs();

// Event-driven shared-mode WASAPI capture on an MMCSS "Audio" thread: a
// microphone, or what the default playback device plays (loopback, ADR-013).
class WasapiCapture final : public AudioSource {
 public:
  // A capture device, by its endpoint ID.
  static std::unique_ptr<WasapiCapture> microphone(const std::wstring& endpoint_id,
                                                  AudioPacketCallback on_packet,
                                                  AudioLostCallback on_lost);
  // What the default playback device plays. Throws `audio.system-unavailable`
  // when there is none or it cannot be opened.
  static std::unique_ptr<WasapiCapture> system_audio(AudioPacketCallback on_packet,
                                                    AudioLostCallback on_lost);
  ~WasapiCapture() override;

  void start() override;
  void stop() noexcept override;

 private:
  struct Codes {
    const char* unavailable;
    const char* format;
    const char* lost;
  };

  WasapiCapture(IMMDevice* device, bool loopback, Codes codes, AudioPacketCallback on_packet,
                AudioLostCallback on_lost);
  void run();

  Codes codes_;
  winrt::com_ptr<IAudioClient> client_;
  winrt::com_ptr<IAudioCaptureClient> capture_;
  winrt::handle ready_event_;
  AudioPacketCallback on_packet_;
  AudioLostCallback on_lost_;
  std::atomic<bool> running_{false};
  std::thread thread_;
};

}  // namespace usee::recorder_host
