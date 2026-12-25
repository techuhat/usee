# Recorder host protocol, version 1.6

Electron main controls the native recorder host (`native/recorder-host`) over one named pipe per host process. The canonical message schemas are in `packages/contracts/src/recorder-protocol.ts`; the C++ host is checked against them by `tests/integration/recorder-host.test.ts`, which parses every message and journal line the real host writes.

## Launch and authentication

Main starts `recorder-host.exe` with no command-line arguments and a minimal environment (`packages/adapter-recorder-host/src/launch-recorder-host.ts`):

| Variable                | Value                                                              |
| ----------------------- | ------------------------------------------------------------------ |
| `USEE_PIPE_NAME`        | `\\.\pipe\usee-recorder-<32 lowercase hex>`, random per launch     |
| `USEE_HOST_TOKEN`       | 64 lowercase hex characters (256 bits), random per launch          |
| `USEE_STAGING_ROOT`     | Absolute local directory; the only place the host writes           |
| `USEE_SYNTHETIC_SOURCE` | `1` to offer the synthetic test pattern and test tone (tests only) |

The host validates all of them, removes the token from its own environment, and creates the pipe:

- The DACL allows only the current user and SYSTEM.
- `PIPE_REJECT_REMOTE_CLIENTS`, and `FILE_FLAG_FIRST_PIPE_INSTANCE` so creation fails if another process already owns the name.
- One instance, one client per host lifetime. The client must also be the host's parent process.

The first request must be `hello` with the token, compared in constant time. Anything else, a wrong token, or an unsupported major version closes the connection. When the client disconnects, the host finalizes any active session and exits, so no recorded segment is lost.

## Framing

Each message is a 4-byte little-endian payload length followed by that many bytes of UTF-8 JSON. Lengths of 0 or above 65,536 bytes are protocol violations and close the connection. Frames may be split or merged across reads.

## Messages

```text
client → host   { "kind": "request",  "id": "<opaque>", "method": "<name>", "params": { … } }
host → client   { "kind": "response", "id": "<same>", "ok": true,  "result": { … } }
host → client   { "kind": "response", "id": "<same>", "ok": false, "error": HostError }
host → client   { "kind": "event", "name": "<name>", "data": { … } }
```

`HostError` is `{ category, code, retryable, detail? }`. `category` is one of `capture`, `audio`, `encoding`, `storage` or `native`; `code` is `<category>.<kebab-case-reason>`; `detail` is support-safe text such as an HRESULT, never a path or device name. Main maps it to an `AppError` with `hostErrorToAppError`.

## Methods

| Method            | Params                                                                                                                                                                                                                                                                                                                                                                                                 | Result                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hello`           | `protocolMajor`, `protocolMinor`, `token`                                                                                                                                                                                                                                                                                                                                                              | `protocolMajor`, `protocolMinor`, `hostVersion`, `capabilities { displayCapture, microphone, systemAudio (since 1.4), pause, screenshots (since 1.5), syntheticSource }`                           |
| `listDisplays`    | none                                                                                                                                                                                                                                                                                                                                                                                                   | `displays[] { id, name, x, y, width, height, isPrimary, isAll (since 1.6), refreshRateHz }`                                                                                                        |
| `listWindows`     | none (since 1.3)                                                                                                                                                                                                                                                                                                                                                                                       | `windows[] { id, title, width, height }`, at most 64, front first                                                                                                                                  |
| `listAudioInputs` | none                                                                                                                                                                                                                                                                                                                                                                                                   | `inputs[] { id, name, isDefault }`                                                                                                                                                                 |
| `startSession`    | `sessionId`, `sourceKind` (since 1.3: `display` when absent, `window` or `region`), `displayId` for a display or a region, `windowId` for a window, `region { x, y, width, height }` for a region, `frameRateNumerator`, `frameRateDenominator`, `includeCursor`, `trackPointer` (since 1.2), `segmentDurationMs` (2,000–60,000), `audioInputId` or null, `systemAudio` (since 1.4; false when absent) | `sessionId`, `video { width, height, encoderName, hardwareEncoder }`, `audio { sampleRateHz, channels }` or null                                                                                   |
| `stopSession`     | `sessionId`                                                                                                                                                                                                                                                                                                                                                                                            | `sessionId`, `durationUs`, `framesCaptured`, `framesEncoded`, `framesDropped`, `audioDiscontinuities`, `audioFailed`, `systemAudioFailed` (since 1.4), `segments[]`, `failure` (HostError or null) |
| `pauseSession`    | `sessionId` (since 1.5)                                                                                                                                                                                                                                                                                                                                                                                | `sessionId`, `paused` (true), `elapsedUs`                                                                                                                                                          |
| `resumeSession`   | `sessionId` (since 1.5)                                                                                                                                                                                                                                                                                                                                                                                | `sessionId`, `paused` (false), `elapsedUs`                                                                                                                                                         |
| `takeScreenshot`  | `sessionId` (since 1.5)                                                                                                                                                                                                                                                                                                                                                                                | `sessionId`, `fileName`, `width`, `height`                                                                                                                                                         |
| `mergeSession`    | `sessionId`, `verifyHashes` (since 1.1)                                                                                                                                                                                                                                                                                                                                                                | `sessionId`, `fileName`, `durationUs`, `bytes`, `sha256`, `videoFrames`, `hasAudio`, `segmentsMerged`, `segmentsSkipped`, `waveform` or null                                                       |
| `shutdown`        | none                                                                                                                                                                                                                                                                                                                                                                                                   | empty; the host finalizes any session and exits                                                                                                                                                    |

Display and audio IDs (`display-<8 hex>`, `audio-<8 hex>`) are hashes of the OS device names, so names and endpoint IDs never cross the pipe. A display ID stays valid while the display topology is unchanged. With `USEE_SYNTHETIC_SOURCE=1` the host also lists the display `synthetic-0`, a 1280 x 720 checkerboard with a box that moves a step every 250 ms after capture starts. It gives a picture at each of its 60 refreshes a second for two seconds, then for two seconds only when the box moves, as Windows does while little changes. Beside it the host lists the audio input `synthetic-audio`, a 440 Hz tone for the first half of every second. Since 1.4, a session that records the synthetic display or window and asks for `systemAudio` records the synthetic system tone in place of the playback device: 880 Hz for the second half of every second, so a test tells the two apart.

With two or more displays the host lists one more, last: `all-displays` (since 1.6, ADR-021), with `isAll` and the rectangle around the others as its place, unless a side of that is over 16,384 pixels. Its session records every display into one picture, each where Windows has it, and black where there is none. The first picture is whole, and comes once each display has given one. A display keeps the place and the size it had at the start. `startSession` refuses all displays with `capture.source-unavailable` when fewer than two are left, and a region of them with `native.invalid-params`; a display that goes away while they are recorded fails the session with `capture.source-closed`, as it does alone. With the synthetic source the host also lists `synthetic-all`: `synthetic-0` and, to its right, a second one of 960 x 600 whose bottom edge is level with it.

Window IDs (`window-<16 hex>`, since 1.3) come from the window's handle and stay valid while it is open. `listWindows` offers the windows a user would choose (ADR-009): top-level, visible, not minimized, not cloaked by the shell, titled, not tool windows, and not of the host's parent process, usee itself. A title crosses the pipe only in this reply, for the picker; the journal and the log name a window by its ID. Titles are cut to 128 UTF-16 units, with any lone surrogate replaced, so a full list fits one frame. `startSession` finds the window again by its ID and refuses one that is no longer listed with `capture.source-unavailable`. The recording keeps the size the window had when it started; a window that closes while it is recorded fails the session with `capture.source-closed`, and what was recorded until then is kept. With the synthetic source the host lists `window-synthetic` first: the synthetic pattern at 960 x 600, recorded as a window session.

A recording can be paused (since 1.5, ADR-014). `pauseSession` holds it and `resumeSession` continues it; each replies with the recording's elapsed time, which leaves pauses out, and asking for the state it is already in changes nothing. The pause is left out of every stream, so the recording plays as one take: no picture shown during a pause is taken, each later one moves earlier by the pauses before it, and what the screen shows at the resume goes on from the moment of the pause; an audio packet keeps only the part captured outside a pause and the first one after a resume is placed as after a device gap, and pointer events inside a pause are dropped and later ones moved earlier. Segments therefore still tile the clock and audio still ends with the video. `stopSession` while paused ends the recording where the pause began.

`takeScreenshot` (since 1.5) writes the newest frame of an active session, cropped as the recording is to a region or a window and with a pixel for each of the screen's, as an opaque PNG in the session directory: `screenshot-00000.png`, then `screenshot-00001.png` and so on. It fails with the retryable `capture.screenshot-unavailable` before the first frame, and with `storage.screenshot-failed` when the file cannot be written. A session ID that is not the active session's fails `pauseSession`, `resumeSession` and `takeScreenshot` with `capture.session-not-found`.

A region (since 1.3) is a rectangle of one display in its pixels, at least 64 x 64 and wholly inside the display, which the host checks against the display's size (`native.invalid-params` otherwise). The display is captured as usual, and only the rectangle of each frame is read on the GPU as it is converted for the encoder, so the recording has the region's size. Main sends even sides, so H.264 encodes the region unscaled; on the development machine the GPU's encoder refused regions as small as 128 x 96 and the session used Windows' software encoder, as it does for any size the GPU refuses. The pointer is normalized to the region, and the synthetic pointer too when a region of the synthetic display is recorded.

### Pointer stream

With `trackPointer` the host writes `pointer.ndjson` in the session directory: everything the editor needs to draw the cursor itself, and nothing more. It never reads the keyboard. The first line is a header:

```json
{
  "format": "usee.pointer",
  "version": 1,
  "sessionId": "…",
  "coordinateSpace": "capture",
  "display": { "width": 3840, "height": 2160, "dpiScale": 2.0 }
}
```

Hosts before 2026-11-18, under the working title, wrote `screen-studio.pointer`, which readers still accept.

Each further line is one event, at session time in microseconds: `move` (`x`, `y`), `down` and `up` (`button`: `left`, `right`, `middle`, `x1`, `x2`, plus `x`, `y`), `shape` (a standard cursor kind such as `arrow`, `text` or `pointer`; a cursor an application drew itself is `arrow`) and `visibility` (`visible`). Positions are normalized to what is captured, 0 to 1 across its width and height, and may fall outside it: the display, the rectangle around all of them, or a window's extended frame bounds, read again at every poll because the window may move. For a window, the header's `display` is the captured size and the scale of the display the window is on; for all displays, the scale is that of the primary one. Position and shape are polled at 120 Hz and recorded when they change. Buttons come from raw mouse input on a message-only window, so they arrive while another application has focus. Since 1.5, on a window of usee's own that Windows leaves out of captures, such as the recording bar, the pointer is recorded as hidden and nothing else of it is recorded, presses and releases included; when it leaves, its position and shape are recorded afresh (ADR-014). Lines are flushed at least every 500 ms, so a crash loses at most that much; a reader skips a line cut off by one. With the synthetic display, a synthetic pointer circles the frame every 4 seconds of the session clock and clicks once a second instead of reading the real mouse, so it is at the same place at the same moment of every recording.

The journal's `session-started` record names the file (`pointer: {"fileName":"pointer.ndjson"}`, or null). The project importer moves it to `metadata/interactions/<session>.pointer.ndjson` as the session's `event` asset.

### Merging a session

`mergeSession` joins a finished session's segments into one MP4, `recording.mp4`, holding the H.264 video and, when audio was recorded, the AAC audio. It remuxes without re-encoding, interleaving the two streams by time. The host takes the segment list from its own journal rather than the request, so the request stays small however long the recording is; only `segment-closed` records whose file name is the host's own `video-NNNNN.mp4`/`audio-NNNNN.m4a` pattern are used. Segments whose file no longer matches its record (size, and SHA-256 when `verifyHashes` is true, as recovery asks) are skipped and counted in `segmentsSkipped`.

The merge writes `recording.partial.mp4` and renames it once finalized, then decodes the audio into `waveform.json` (see [project-format.md](project-format.md), "Derived artifacts"), again through a `.partial` file. A waveform failure is logged and returns `waveform: null`; the merge itself still succeeds. It fails, and main imports the segments one clip each instead, with:

- `capture.session-active`: the session is still recording.
- `storage.session-not-found`: no journal for that session.
- `storage.nothing-to-merge`: no usable video segment.
- `encoding.merge-incompatible`: segments disagree on the codec configuration, as after a mid-session switch to the software encoder.
- `encoding.merge-gap`, `encoding.merge-overlap`: audio segments that do not tile, or video segments that overlap.
- `storage.disk-full`, `storage.merge-failed`, `storage.segment-unreadable`: reading or writing failed.

The host's request loop is busy while it merges; main allows a merge up to 30 minutes.

## Events

| Event                   | Data                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `session.state`         | `sessionId`, `state` (`recording`, `finalizing`, `completed`, `failed`), `error` or null                                           |
| `session.segment`       | `sessionId` and one segment: `stream`, `index`, `fileName`, `startUs`, `durationUs`, `bytes`, `sha256`, `frames`                   |
| `session.metrics`       | `sessionId`, `elapsedUs`, `framesCaptured`, `framesEncoded`, `framesDropped`, `audioFrames`, `audioDiscontinuities` (every 500 ms) |
| `session.stream-failed` | `sessionId`, `stream`, `error`; the session continues without that stream                                                          |

`framesCaptured` counts the pictures the source gave, and `framesEncoded` those in the segments. The two differ: a source faster than the recording gives more than are taken, and while nothing changes a picture is taken again to begin a segment, or as a keyframe. `framesDropped` counts the pictures the recording had room for and was too late to take; what was shown during a pause is not among them.

Clients ignore event names they do not know, so a minor version can add events.

## Session directory and journal

A session writes only to `<staging root>/<sessionId>/`:

```text
journal.ndjson       one record per line, flushed to disk before the host continues
video-00000.mp4      H.264 segments; each starts with a keyframe and plays on its own
audio-00000.m4a      AAC segments (when audio is recorded); see below
recording.mp4        written by mergeSession, with waveform.json
pointer.ndjson       the pointer stream (with trackPointer)
screenshot-00000.png screenshots (since 1.5), which the shell moves out at once
```

Journal records: `session-started` (what was recorded, as `sourceKind`, the display's or window's ID and a region's rectangle since 1.3; video format, encoder, audio format and, since 1.4, the audio's `sources`: `microphone`, `system` or both), `segment-closed` (the segment fields above), `session-paused` and `session-resumed` (since 1.5, each with `atUs`, the elapsed time without earlier pauses), `stream-failed`, `session-failed`, and `session-finalized`. Hosts of 1.3 to 1.5 built before 2026-12-23 gave that last one a `captureLatencyUs`: how much older than its frame's time a picture was, the median over the session, negative for one shown after it (ADR-010). Pictures have been at their own times since (ADR-017). After a crash, the `segment-closed` records whose files still match their size and SHA-256 are exactly the recoverable recording.

All times are integer microseconds from the session epoch, a QueryPerformanceCounter reading taken when recording starts. A picture is in the video at the time Windows gives it (`SystemRelativeTime`), when the screen showed it, and lasts until the next one; the first stands for the start. The frame rate asked for is therefore the most a recording takes, not a grid (and at most 30 where the processor has to encode, which the journal's `video` then says, ADR-020): two pictures are at least three quarters of a frame apart, unless the second is the last before the screen stands still (ADR-017). Segment start and end are rounded once each and the duration is their difference, so consecutive segments tile the clock with no gap or overlap.

Audio comes from one AAC encoder for the whole session, starting at the epoch (silence covers the moment before the first packet). Each 1024-sample AAC frame goes to the segment its first sample falls in, so audio segments hold whole frames, end within one frame (21.3 ms) of the video boundary, and tile exactly. Joining them again is therefore exact: one encoder per segment would have added a priming gap at every boundary.

System audio (since 1.4, ADR-013) is what the default playback device plays, captured with WASAPI loopback. With it, a mixer comes before the encoder: each source's packets land on the session clock at their capture time, or straight after the same source's previous packet when within 20 ms of it, and the mixer feeds the encoder their sum, clipped to 16 bits, 100 ms behind real time, with silence where no source sent anything (loopback sends nothing while nothing plays). A playback device that cannot be opened fails the start with `audio.system-unavailable`; one lost while recording falls silent, is logged as `session.system-audio.lost` and sets `systemAudioFailed`, and the microphone goes on. A microphone lost while system audio records falls silent and sends `session.stream-failed` for audio, and the track goes on. With or without system audio, nothing is written after the moment Stop was asked for, so the audio ends with the video however long stopping takes.

## Versioning

The major version changes for any incompatible change to framing, a method, or a required field. The minor version may add optional fields, methods or events. Version 1.1 added `mergeSession` and the synthetic audio input; 1.2 added `trackPointer` and the pointer stream; 1.3 added `listWindows`, window and region sessions (`sourceKind`, `windowId`, `region`) and the session's capture latency (`captureLatencyUs`, no longer written since 2026-12-23); 1.4 added system audio (`systemAudio` in `startSession` and in `hello`'s capabilities, `systemAudioFailed` from `stopSession`, and the journal's audio `sources`); 1.5 added pausing (`pauseSession`, `resumeSession`, the `pause` capability and the journal's `session-paused` and `session-resumed`) and screenshots (`takeScreenshot` and the `screenshots` capability); 1.6 added all displays as one (`all-displays` and `isAll`). A shell launches only a host whose major version it supports, and updates replace shell and host together (docs/ipc.md, "Versioning").
