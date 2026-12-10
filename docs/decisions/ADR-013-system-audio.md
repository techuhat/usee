# ADR-013: System audio

- Status: Accepted
- Date: 2026-12-10
- Owner: the project owner; system audio is first in the roadmap's build order (docs/roadmap.md, "Order"). Maintained with the recorder host.

## Context

usee records the microphone and nothing else that is heard. Tutorials, demos and bug reports often need the sound the computer plays: an app's alert, a video, a game. The roadmap lists system audio first, "chosen per recording like the microphone", and each Phase 8 feature needs a design, a privacy and security review, and a benchmark and maintenance owner before it is built (docs/development-phases.md).

The recorder host records one continuous AAC track from one audio source, on the session clock, cut into segments that tile it exactly (docs/recorder-host-protocol.md, "Audio"). Everything after it, the merge, the waveform, the preview and the export, expects at most one audio track.

## Decision

### What is recorded

System audio is what the default playback device plays: Windows' mix of every app's sound, captured with WASAPI loopback in shared mode, event-driven (supported since Windows 10 1703; usee needs 2004). Windows converts it to 48 kHz stereo 16-bit PCM, the microphone's format. The device is the one that is the default when the recording starts; a recording does not follow a change of default device, a documented limit.

### One track, mixed in the host

With both system audio and a microphone, the host mixes them into the one AAC track, sample by sample, clipped to 16 bits, so nothing after the host changes. The editor therefore cannot set their volumes apart; when per-clip volume arrives (docs/roadmap.md), recording them as two tracks can be weighed again.

The mixer places each source's packets on the session clock: a packet lands at the frame its capture time names, except that a packet starting within 20 ms of where the same source's previous packet ended follows it directly, so timing jitter never makes a click. Further off than that, the source re-anchors at its capture time, which also takes up the drift between two devices' clocks in small steps. The mixer writes 100 ms behind real time, so packets arrive before their place is written, and writes silence where no source sent anything: loopback sends nothing while nothing plays. A packet that arrives after its place was written is dropped and counted.

A microphone alone keeps the path it has today. Either way the track ends where Stop was asked for, as the video does: nothing is written after that moment, however long stopping takes.

### Choosing it

The record card has a System audio switch, off on a first start. The settings remember it, like the frame rate: once switched on, on the record card or in Settings, it stays on for the next recordings until it is switched off. The settings hold that on or off alone, never a device. The owner chose this on 2026-12-10: in the first real recording the switch had been left off, so no sound was recorded. The microphone is still chosen for each recording and never remembered (docs/security.md, "Permissions and user intent"). When both are on, the record card suggests headphones, because a microphone near speakers records the system's sound a second time, late.

Recorder protocol 1.4 adds an optional `systemAudio` to `startSession` (false when absent) and a `systemAudio` capability to `hello`. The journal's `session-started` record lists the audio's sources, and `stopSession` reports `systemAudioFailed`.

### Failures

- No playback device when the recording starts: the start fails with `audio.system-unavailable`, since the user asked for its sound.
- Loopback lost while recording, for example a device unplugged: its part of the mix falls silent, the host logs `session.system-audio.lost`, `systemAudioFailed` is true, and the recording and microphone go on.
- A microphone lost while system audio records: its part falls silent and the host sends `session.stream-failed` for audio as today, so the record card shows it; the track goes on with system audio.

### Tests

Automated tests never capture what the computer really plays. When a session records the synthetic display or window, its system audio is the synthetic system tone, 880 Hz in the second half of every second, while the synthetic microphone sounds in the first half, so a test tells them apart in the waveform. The mixer's placement, jitter, re-anchoring, silence, clipping and late packets have unit tests in the host.

## Privacy and security review

- System audio can hold anything the computer plays: a call, a notification, another person's voice. It is never on by default: it is recorded once the user switches it on, and until they switch it off. The record card shows the switch before every Start, and Settings shows it too.
- The host opens the default playback device itself. No device name or endpoint ID crosses the pipe or reaches a log, and the renderer gets no new list.
- Recordings stay on the computer as before; PRIVACY.md and docs/security.md list system audio.
- No new IPC channel: one boolean in the existing start request, checked by its schema in main and by the host.

## Benchmark and maintenance

Loopback is one more shared-mode capture stream, and mixing 96,000 samples a second is small beside encoding video. The synthetic tests run in the suite on every push; before a release the owner records real system audio once, with and without a microphone, and compares the host's processor use on a 60-second recording with system audio off and on. The recorder host's maintainer owns it, with the microphone capture it sits beside.

## Consequences

A recording can carry what the computer plays, with or without a voice over it. Once switched on, it stays on for the next recordings too. Without a playback device, every start then fails with `audio.system-unavailable` until one is connected or the switch is turned off, and the error message says so. Speakers and a microphone together record an echo, which the switch's hint warns about. Audio that Windows protects, such as some streamed video, may be silent in the recording, as it is to any loopback capture (docs/recording-pipeline.md). Only the default device is recorded and only the whole mix: Windows' process loopback (Windows 10 2004 and later) could later record one app alone, or leave one out.
