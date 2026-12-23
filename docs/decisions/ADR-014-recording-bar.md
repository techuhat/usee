# ADR-014: The recording bar, pause and screenshots

- Status: Accepted
- Date: 2026-12-10
- Owner: the project owner, who asked for it on 2026-12-10. Maintained with the recording flow: the shell for the bar, the recorder host for pause and screenshots.

## Context

Once a recording starts, usee minimizes its window and offers Stop in the tray and through <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F10</kbd>. A recording cannot be paused, and a still of what is recorded means another tool. The owner asked for an overlay that takes over once recording starts, with Screenshot, Pause and Stop, and for usee itself never to appear in the recording, so that recordings look professional.

Each Phase 8 feature needs a design, a privacy and security review, and a benchmark and maintenance owner before it is built (docs/development-phases.md).

## Decision

### The bar

The recording bar is a small window, 328 × 52 DIPs, that shows the app's own page at `#recording-bar`, with the same sandbox, preload and content security policy as every usee window. It shows the recording's time and three buttons: Pause (Resume while paused), Screenshot and Stop.

- It opens when the recording starts, centred near the bottom of the work area of the display the pointer is on. That is where the user's attention is at that moment. It can be dragged anywhere by its grip. It stays above other windows at the `screen-saver` level, as the area picker does.
- It is not focusable. Clicks reach it without activating it, so the app being recorded keeps the focus and still looks active in the recording. Windows keeps it off the taskbar, and as a tool window it is out of Alt+Tab. The keyboard cannot reach it, so the shortcut, the tray and the main window still stop a recording.
- It stays while the recording is saved, showing "Saving…", and closes when the recording completes or fails. The main window then comes back with the editor, as before.
- Closing the main window during a recording closes the bar too. usee then quits and saves the recording first, as it did before the bar existed.

### Out of the recording

- The bar asks Windows to leave it out of every capture. Electron's `setContentProtection(true)` calls `SetWindowDisplayAffinity` with `WDA_EXCLUDEFROMCAPTURE` (Windows 10 2004 and later, which usee requires). Windows.Graphics.Capture, which usee records with, then never sees it, and neither do other apps' screenshots or screen shares.
- With "Hide usee while recording" on, the default, the main window is excluded the same way from Preparing until the recording ends. It stays out of the picture even when brought back from the taskbar during a recording. With the setting off, the window stays where it is and can be recorded, which is how usee records itself.
- The pointer on usee's windows that are left out of the recording is left out too. At each poll and each button press the host looks at the top-level window under the pointer. If it belongs to the host's parent, the shell, and Windows leaves it out of captures, the pointer is on usee's controls. The pointer stream then records it as hidden and nothing else of it: no move, no change of shape, no press and no release. When it leaves, its position and shape are recorded afresh. With "Hide usee while recording" off, the main window is in the picture, so the pointer on it is recorded as on any app.
- The editor counts a rest of the pointer as a place to zoom in on only while the pointer shows, and the camera follows a hidden pointer only to where it hid. Using the bar therefore leaves nothing in the video: the cursor disappears where the bar is, and no click effect, zoom or camera move comes of it. The way to the bar is still recorded, since the pointer then moves over what the video shows.

### Pause

Pause holds the recording and Resume continues it. The recording leaves the pause out entirely, so it plays as one continuous take with no cut and no gap.

- The host keeps the list of pauses on its QueryPerformanceCounter clock (`PauseClock`). Every stream takes its capture time through it.
- The encoder waits while paused and gives each later frame its time plus the pauses before it.
- An audio packet keeps only the part captured outside a pause. The first packet after Resume starts a new run, filled like a device gap.
- A pointer event inside a pause is dropped, and later events move earlier by the pauses before them.

As a result segments still tile the clock, audio still ends with the video, and the capture latency is measured on the recording's own clock. The time the shell shows leaves pauses out. The journal records `session-paused` and `session-resumed` with that time, so a recording recovered after a crash plays the same. Stopping while paused ends the recording where the pause began.

### Screenshots

A screenshot is the newest frame as the recording has it: the same crop for a region or a window. It is a PNG without alpha. Until ADR-016 it had the size of the video, which is scaled to fit 1920 × 1080; since then it has a pixel for each of the screen's.

- It comes from the frame the host already holds, so it needs no second capture and costs the recording nothing. Capture goes on during a pause, so a screenshot taken then shows the screen as it is at that moment.
- The host writes `screenshot-00000.png`, `screenshot-00001.png` and so on into the session directory, its only place to write. Main checks the name against its pattern and moves the file at once to `Pictures\usee` as `usee screenshot 2026-12-10 14-30-05.png`, the local date and time. A name already taken gets " (2)" and so on; nothing is ever overwritten.
- A screenshot whose move fails stays in the staging session and goes when the session is removed. Screenshots are files for the user, like exports, not part of the project.

### Protocol and IPC

Recorder protocol 1.5 adds three methods:

- `pauseSession` and `resumeSession`, which reply with `paused` and `elapsedUs`;
- `takeScreenshot`, which replies with `fileName`, `width` and `height`.

It also adds the capabilities `pause` and `screenshots`, and the journal records `session-paused` and `session-resumed`, each with `atUs`.

Three IPC channels without parameters, `desktop.recording.pause`, `desktop.recording.resume` and `desktop.recording.take-screenshot`, carry the bar's buttons. The recording state gains `paused`. Main sends state changes to every usee window, so the bar and the main window both follow the recording.

## Privacy and security review

- Nothing new leaves the computer. A screenshot is a new file in the user's Pictures folder, written only when the user asks for one.
- While a recording runs, usee's windows are also invisible to other screen recorders and screen-sharing apps, since Windows leaves them out of every capture. This is the intent, and the bar disappears with the recording.
- The bar is the same renderer bundle under the same content security policy and sandbox. It uses the existing recording channels plus the three new ones. Main checks every sender's origin, as for every window.
- The host still writes only in the session directory. Main checks the screenshot's file name and session ID before moving it, and copies with `COPYFILE_EXCL`, so nothing is overwritten.
- At each pointer poll and button press, the check reads only the process ID of the window under the pointer and, for usee's own windows, whether they are left out of captures. It reads no titles and nothing else of other processes.

## Benchmark and maintenance

- A screenshot is one GPU copy of the latest frame into a staging texture, then a PNG encode on the host's request thread, 0.4 s for a 4K screen on the development machine. The D3D11 context is multithread-protected, so the encoder waits at most for the copy and the map.
- Pause adds a lookup under a mutex per frame, audio packet and pointer event.
- Telling usee's controls apart costs one hit test of the window under the pointer per poll, 120 a second. Windows answers it without sending a message to another thread's window, so a hung app cannot hold the pointer up.

Tests cover each layer:

- `PauseClock` and the PNG writer have native unit tests. So does the pointer on usee's controls: recorded as hidden and nothing else, then afresh once it leaves, while a cursor an app hides is still followed.
- Domain tests check that a rest made hidden is no place to zoom in on, and that the camera holds where the pointer hid.
- A host integration test pauses a synthetic recording for two seconds and checks the result. Three seconds are recorded and segments still tile. Audio ends with the video and the journal holds both records. The capture latency is unchanged, and the pointer leaves no gap. Screenshots match the video's size.
- An end-to-end test drives the bar through pause, screenshot, resume and stop. It checks that the bar is not focusable, that the bar and the main window are excluded from capture only while recording, and that the screenshot lands in the screenshots folder.

That Windows really leaves the windows out of a capture cannot be tested automatically, since tests never capture the real screen. Before a release, the owner records the real screen once with the bar showing and checks that the bar is absent. The shell's maintainer owns the bar, and the recorder host's maintainer owns pause and screenshots.

## Consequences

- A recording can be paused and resumed and still plays as one take. Stills can be taken without leaving it, and neither the bar nor usee's window appears in it.
- The bar cannot be used from the keyboard, so <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F10</kbd> stays the keyboard's way to stop.
- The pointer's way to the bar is in the recording, though the bar is not. On the bar the cursor disappears, and it shows again where it leaves.
- A rest counts only while the pointer shows, for a cursor an app hides too, so both pointer focus strategies are version 2 and older camera runs are made again (project-format.md).
- To record usee itself, turn off "Hide usee while recording".
