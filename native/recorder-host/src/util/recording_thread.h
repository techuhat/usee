#pragma once

#include <avrt.h>

namespace usee::recorder_host {

// The calling thread takes its turn before those of ordinary programs, however
// busy they are, for as long as this lives. `task` is one that Windows knows
// (the Multimedia Class Scheduler Service): "Capture" or "Audio".
class RecordingThread {
 public:
  explicit RecordingThread(const wchar_t* task) noexcept {
    DWORD index = 0;
    handle_ = AvSetMmThreadCharacteristicsW(task, &index);
  }
  ~RecordingThread() {
    if (handle_ != nullptr) {
      AvRevertMmThreadCharacteristics(handle_);
    }
  }

  RecordingThread(const RecordingThread&) = delete;
  RecordingThread& operator=(const RecordingThread&) = delete;

 private:
  HANDLE handle_ = nullptr;
};

}  // namespace usee::recorder_host
