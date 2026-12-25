# ADR-017: Each picture at the moment the screen showed it

- Status: Accepted. Since 2026-12-25 a host that is late takes over every picture that waits instead of the newest alone, and asks Windows for no more pictures than a recording takes ([ADR-020](ADR-020-only-what-changes.md)).
- Date: 2026-12-23
- Owner: the project owner, who asked on 2026-12-23 for the cursor in recordings to move as it really did, with next to no delay. Maintained with the recorder host and the editor's preview.

## Context

The editor draws the pointer over the recorded picture, so the two have to be of the same moment. Two things kept them apart.

**The recording had a grid.** The host wrote a frame at each sixtieth of a second, with the newest picture it had by then. How old that picture was depended on the screen, and on how busy the computer was. ADR-010 measured the age, found it steady to a millisecond, and had the editor read the pointer that much earlier: one number for a whole session, its median.

- It is steady only while the computer has time. In two of the owner's recordings of 2026-12-22, made while other programs were busy, the pictures' ages went from 5.5 to 88.5 ms around a median of 22.5 ms, and from 0.5 to 84.5 ms around 1.5 ms (10th and 90th percentiles). The pointer was off the picture by the difference, up to five frames.
- The encoder worked as hard for a page that stood still as for a film: 60 pictures a second, whether or not anything had changed. When it fell behind, a tick had no frame at all. Those two recordings lost 61 % and 71 % of theirs.
- Even with nothing else to do, the host got only half of the pictures a 60 Hz screen showed (measured below).

**The preview had two clocks.** It drew when Chromium gave it a new frame of the video, and drew the pointer at that frame's time. The video is hidden under the canvas, and Chromium lets a hidden video's frames fall behind the display. The pointer moved by between 2 and 31 ms of its path from one refresh to the next.

## Decision

### A picture is recorded at its own time

The host writes a picture when the screen shows a new one, at the time Windows gives it (`SystemRelativeTime`), and it lasts until the next one. The pointer is stamped on the same clock, so they meet without a correction, however late the host got to the picture. `PictureSchedule` decides which pictures to take, and `VideoRecorder` takes them.

- The frame rate the user chose is the most a recording takes. A picture is taken when it was shown at least three quarters of a frame after the last one, so a screen slightly faster than the recording is taken whole, and one twice as fast every second time. One that comes sooner waits for the next. If none comes, it is taken after all, as it is what the screen goes on showing.
- While nothing changes, nothing is encoded. The picture that stands is taken again only to begin a segment, which has to play on its own, and once as a keyframe at the next even second, where the editor's filmstrip and a jump to any moment start from. The host asks for each keyframe in line with the pictures (`PlaceEncodingParameters`): asked directly, the encoder gives it to whichever picture it is handed next, which may be an earlier one.
- When the host is late, it takes the newest picture, for the time that one was shown. What is lost is the pictures between, never the place of the ones that are kept. `framesDropped` counts those the recording had room for.
- Nothing shown during a pause is taken. What the screen shows at the resume goes on from the moment of the pause.
- The threads that take, convert and write the pictures, and the one that reads the pointer, run in the "Capture" class of Windows' multimedia scheduler, as the audio threads do in theirs, and so ahead of the programs being recorded. The file of the next segment is opened halfway through one: opening an encoder takes some hundred milliseconds on a busy computer, and held up the first picture of whatever segment had just begun.
- Windows is asked for every picture. Since Windows 11 24H2 it leaves out one that comes less than 16 ms after the one before, which on a 60 Hz screen is any that is a hair early; the host sets that interval to 4 ms (`IGraphicsCaptureSession5`). It also gives Windows six textures to draw them into, as one that is given back takes some refreshes to be used again: of a window of 1920 × 1080 one picture in fifty was missing with three, and one in five hundred with six.
- The display and the computer stay on for as long as a recording runs. A display that turns off shows nothing.

**Which moment that is.** Windows' documentation calls `SystemRelativeTime` the time at which the compositor rendered the frame. On this machine it is the refresh at which the display shows it. A picture handed to Windows 1.5 ms before a refresh was captured 3.5 ms after that refresh, so it was composed after it and could only be seen from the next one, which is the time it carried. DXGI's frame statistics name the refresh before.

The journal no longer gives a `captureLatencyUs`. The importer, the editor and export keep it for recordings that have one (ADR-010).

### The preview has one clock

While a recording plays, the preview is drawn once at each refresh of the display. It shows the video's newest frame, and draws the pointer, the camera and the effects at the moment the video will have reached when that refresh is seen. That moment never leaves the frame's own stretch of time, so nothing runs ahead of the picture or falls behind it. A standing request for the video's next frame (`requestVideoFrameCallback`) keeps Chromium from letting the hidden video fall behind.

## Alternatives

- **A latency for each frame, kept beside the video.** The pointer would be right, but the pictures would still sit on a grid, some shown twice and some not at all, and a still page would still cost as much as a film.
- **Keeping the grid and choosing, a little later, the picture that was on the screen at each tick.** It puts the right picture at each tick, but a screen of 59.94 or 75 Hz never fits a grid of 60, and it saves no work.
- **Writing the pointer into the picture.** It could not be hidden, enlarged or smoothed afterwards, which is what the editor is for.

## Consequences

Measured on the owner's machine (Ryzen 3 3250U, one 3840 × 2160 display at 60 Hz, scaled 250 %), with the host as it was and as it is. A window of the test's own changes at every refresh and carries the number of its picture; it is recorded for five seconds at 60 fps and 1920 × 1080. "Right" is the share of moments at which the recording shows the picture that was on the screen when the pointer was read.

| Window and what else runs   | Host | Pictures a second | Right  | Pointer off its picture, p95 / p99 | Host CPU, of one core |
| --------------------------- | ---- | ----------------- | ------ | ---------------------------------- | --------------------- |
| 3840 × 2160, nothing        | was  | 24.6              | 42.0 % | 62.6 / 90.0 ms                     | 78 %                  |
|                             | is   | 58.4              | 97.9 % | 0.0 / 6.8 ms                       | 34 %                  |
| 3840 × 2160, processor busy | was  | 19.6              | 46.7 % | 65.0 / 97.2 ms                     | 66 %                  |
|                             | is   | 55.0              | 99.2 % | 0.0 / 0.5 ms                       | 40 %                  |
| 3840 × 2160, graphics busy  | was  | 24.0              | 69.0 % | 57.9 / 90.2 ms                     | 59 %                  |
|                             | is   | 57.7              | 97.5 % | 0.1 / 10.0 ms                      | 38 %                  |
| 1920 × 1080, nothing        | was  | 29.8              | 42.1 % | 59.7 / 86.0 ms                     | 72 %                  |
|                             | is   | 59.0              | 99.7 % | 0.0 / 0.4 ms                       | 30 %                  |
| 1920 × 1080, both busy      | was  | 23.6              | 40.6 % | 52.8 / 84.6 ms                     | 63 %                  |
|                             | is   | 57.5              | 99.6 % | 0.0 / 0.3 ms                       | 31 %                  |

- The host disturbs what it records less: the 4K window drew 48 to 56 pictures a second while the old host recorded it, and 59 or 60 now. It takes less memory too, graphics memory included: 195 MB in place of 303 MB for a window of 1920 × 1080, and 424 MB in place of 479 MB at 3840 × 2160.
- In the preview, the cursor's way from one refresh to the next is 15.8 to 17.5 ms of its path (1st and 99th percentiles), where it was 2 to 31 ms.
- When the graphics processor is so busy that the whole screen stutters (the 4K window, both loads, at 37 pictures a second), the display shows a picture one or two refreshes after the time Windows gives it. The recording has Windows' time.
- A recording has as many frames as the screen had pictures: a player may call one of a quiet screen "12 frames a second". Exports are at a constant rate, as before.
- A recording that is not opened in usee plays the same in any player that follows a frame's own time, which all that were tried do.
- The first picture stands for the start of the recording, though Windows took a moment to give it.
- Projects and the protocol stay as they are.
