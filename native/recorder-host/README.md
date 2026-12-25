# Native recorder host

The independently restartable C++20/WinRT process that owns capture, audio and live encoding. Electron main launches and supervises it; nothing here knows about projects or UI.

## Responsibilities

- Windows Graphics Capture of one display, a region of it, one window (ADR-009) or all displays in one picture (ADR-021) through D3D11: each new picture at the time the screen showed it, at most 30 or 60 a second (ADR-017).
- WASAPI capture of the microphone and of what the computer plays (ADR-013), and the pointer with its clicks, on the same QPC session clock.
- Pause, and screenshots while recording (ADR-014).
- Colour conversion and scaling with its own pixel shaders, H.264 at a constant quality (Media Foundation, hardware with a software fallback; ADR-016) at the largest size the encoder keeps up with (ADR-018), and AAC, in self-contained segments.
- A journal flushed per record, and segments hashed with SHA-256, for crash recovery.
- Bounded memory under load: one held picture and fixed GPU texture pools; pictures it is too late to take are left out and counted.
- A synthetic test-pattern source, so automated tests never capture the real screen.

## Forbidden responsibilities

- React/UI state, project semantics, undo/redo, persistence policy, user settings, and arbitrary FFmpeg command building.
- Sending raw frame/PCM data to Electron IPC.
- Loading plugins/DLLs or executables from user-provided project paths.

## Protocol

See [docs/recorder-host-protocol.md](../../docs/recorder-host-protocol.md). The canonical schemas are in `packages/contracts/src/recorder-protocol.ts`; `tests/integration/recorder-host.test.ts` runs the real host and validates every message and journal line it writes against them.

## Layout

```text
src/main.cpp, host_server.*   process entry, request dispatch, events
src/ipc/                      named-pipe server (DACL, first instance, overlapped I/O)
src/protocol/                 framing, JSON helpers, message envelopes
src/capture/                  D3D11 device, display enumeration, WGC capture, synthetic source
src/audio/                    WASAPI microphone capture and endpoint enumeration
src/encode/                   colour conversion and scaling, H.264 and AAC segment writers, GPU sample pool
src/session/                  recording session, video recorder and its schedule, journal, clocks, worker queue
src/util/                     errors, launch configuration, logging, SHA-256, UTF-8
tests/                        unit tests (no third-party framework)
```

## Build and test

Requires Visual Studio Build Tools 2019 16.11 or newer with the x64 C++ tools, and Windows SDK 10.0.22000 or newer.

```sh
npm run build:native             # Release build plus unit tests
node scripts/build-native.mjs --debug --no-tests
```

The script finds Visual Studio with `vswhere`, enters its developer environment, and uses the CMake and Ninja bundled with it. The build compiles the shaders with `fxc` from the Windows SDK. The executable, which holds them, is `build/release/recorder-host.exe`, built with the static CRT and `/W4 /WX`. With the host built, `npm test` also runs the integration tests that drive it.
