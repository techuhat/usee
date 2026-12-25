# Changelog

Notable changes to usee are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.6] - 2026-12-25

[@BrannonKing](https://github.com/BrannonKing) opened four issues in one hour, and with this release all four are built. The issue list is now so quiet that you can hear the laptop's fan, which has less to do while you record, too.

### Added

- A recording can go after another. "Add recording", beside Export, lists the others and puts the one you choose after the end, with its cuts, zooms and blurs, as one step to undo. A recording of another shape is fitted in whole, over the same background. It takes a moment however long the recording is, and no space on the disk, as both projects share the file. [@BrannonKing](https://github.com/BrannonKing) asked for this ([#11](https://github.com/techuhat/usee/issues/11)).
- All your screens in one video. With two or more displays, Screen in the record card offers "All displays": one wide recording with each screen where Windows has it. The camera zooms into it as into any other, so a click on the left screen and a build failing on the right one make it into the same take. [@BrannonKing](https://github.com/BrannonKing) asked for this ([#9](https://github.com/techuhat/usee/issues/9)). It was built and tested on a laptop with exactly one screen, so if you have two, please say how it went.

### Changed

- usee weighs less on the computer while it records. On Windows 11 24H2 and later it takes and converts only the part of the screen that changed: for a small change, a blinking caret or a word being typed, a sixth of the graphics card's work it used to be. A recording at 30 fps no longer has Windows draw 60.
- The red light of the recording bar goes on and off with the seconds. It used to fade in and out without a break, for which the computer drew the whole screen again 60 times a second. The one thing that never sat still during a recording turned out to be usee.
- On a computer without a hardware video encoder a recording takes at most 30 pictures a second, so that the processor has time left for what you are recording.
- A recording much wider than a screen, such as a window stretched across two or an ultrawide of 32:9, keeps more of its pixels, in the recording and in the export. "1080p" used to leave it 540 lines, which is half a promise.

### Fixed

- What the screen showed while a recording was paused is no longer counted as dropped frames.

## [0.1.5] - 2026-12-24

The second release in one day. The Delete button was listed as an evening's work, and for once an estimate was right.

### Added

- A recording can be deleted where it is listed. The Delete button beside its date, on Home and under Recordings, asks once and moves the recording to the Recycle Bin, so take 14 can still come back when it turns out to have been the good one. A recording that is being exported stays until its export has ended. [@BrannonKing](https://github.com/BrannonKing) asked for this ([#10](https://github.com/techuhat/usee/issues/10)).

### Fixed

- Home fits its window again. It scrolled by six pixels, which is not much to look at and very hard to stop noticing.

## [0.1.4] - 2026-12-24

The largest release so far, in a download 18 MB smaller than the last one. That is not how software usually works, so enjoy it while it lasts.

### Added

- An image behind the recording: choose a PNG, JPEG or WebP picture in the Canvas panel and show it sharp or blurred. The project keeps its own copy, so you can move or delete the file.
- A highlight at the cursor, so that viewers see where it is: a circle around it, or a line across the picture to read along, in a highlighter's colours. With the spotlight on, the line dims everything above and below it. Choose it for one recording in the Cursor panel, or for every new one on Home or in Settings.
- A light theme. Home, Recordings, Settings and the welcome tour are light or dark as Windows is; the editor stays dark, the better to judge a picture in.
- Home shows how your next recording will look, and moves as you switch on zooming or 3D motion.

### Changed

- A new look, drawn in plain greys so that nothing beside your recording tints it, with a typeface and an icon to match. It replaces the navy interface and its gradients.
- The editor gives the picture more room. The project's name, undo, redo and Export are in the window's title bar, the panel beside the picture is as tall as the window, and it lists the keyboard shortcuts while nothing is selected.
- Eleven plain backgrounds, from chalk to black, replace the gradient presets. A plain colour can still run into a second one of your choice, and projects you have keep their background. New projects start on black instead of navy.
- The cursor and the annotations offer the same six colours. A cursor keeps the colour it has.
- The pictures in your list of recordings are twice as sharp, for recordings made from now on.
- A recording takes the space its picture needs. A page of text takes about a tenth of what it did, and less still while nothing on it moves; a game or a film can take more, so that it stays sharp.
- A recording is as large as your screen, up to 4K, where your graphics card keeps up with that at the frame rate you chose, and 1440p or 1080p where it does not. It used to be 1080p at most. At 30 fps many computers get a larger recording than at 60 fps, which shows when the editor zooms in. A screen turned upright is no longer squeezed into 1080 rows.
- An export is as sharp while it moves as while it rests. Each zoom, scroll and new page used to come out smeared for a moment. Files are usually smaller too, as a page that stands still takes next to nothing; a video that moves all the time gets larger.
- An export keeps its speed while you do something else. With usee minimized or behind another window it could take several times as long. The computer also stays awake until the export is done.
- A screenshot taken while recording has the screen's own resolution, also where the recording is smaller.
- A recording has every picture the screen showed, up to the frame rate you chose, where on a 60 Hz screen it used to have about half of them. It also takes less than half the processor time, so what you record runs more smoothly.
- The display stays on while a recording runs.
- usee takes less room. The download is 18 MB smaller and the installed app 50 MB, and the installer no longer keeps a copy of itself on your computer, more than 100 MB that nothing used. Installing this version removes the copy an earlier one left.
- Dates look the way your Windows is set to write them.
- A recording's folder holds only what is in it, without the five empty folders beside.
- Opening a project saves it in a new format, version 12, which usee 0.1.3 and older cannot open.
- usee now runs on Electron 45.8.2, up from 45.3.4, with the security fixes Chromium and V8 have had since.

### Fixed

- An export plays each clip's sound where the clip is. After a cut, the sound of every later clip used to start at the beginning of the video, over the first one, and its own place was silent. [@BrannonKing](https://github.com/BrannonKing) reported it together with its cause and the fix ([#12](https://github.com/techuhat/usee/issues/12)). Thank you.
- The cursor is where it was. It used to be up to a tenth of a second off the picture, most of all while other programs kept the computer busy, and to move in uneven steps while the preview played.
- A cursor at rest stays at rest. It used to drift slowly toward the place it went next, and a smoothed one could set off up to a tenth of a second before the real one did.
- Text in recordings is black, white or grey again where it is so on the screen. Its edges used to turn blue or yellow, and thin strokes of a screen larger than 1080p broke when it was recorded at 1080p.
- A new page is sharp in its first picture. It used to start blurred and sharpen over the next ones.
- A recording of a small window keeps its colours: the file now says which it holds, where players had to guess.
- A blurred area has no thin dark line around it any more, which showed on a light page.
- No thin grey line at two edges of a video. One could show on a white page while the camera was not zoomed in, in videos of a window or of a screen such as 1366 × 768, whose shape does not come out in whole pixels.
- Exporting a recording that this computer cannot decode in order, only seek through, no longer fails now and then with "A video frame could not be rendered", and no longer shows some frames late.

## [0.1.3] - 2026-12-11

### Added

- System audio: a switch on the record card records what the computer plays, alone or mixed with the microphone. It is off until you switch it on, and then stays on for the next recordings until you switch it off, on the record card or in Settings.
- A recording bar: once a recording starts, a small bar pauses and resumes it, takes screenshots of what is recorded into `Pictures\usee`, and stops it. The bar never appears in the recording, and neither does usee's window while "Hide usee while recording" is on. A paused stretch is left out, so the recording plays as one take. Using the bar leaves no trace either: the cursor disappears while it is on the bar, with no click effect or zoom there.
- usee is in the [Microsoft Store](https://apps.microsoft.com/detail/9n7gb8ld2g62), which installs it without a SmartScreen warning and keeps it up to date; the README, the website and the release notes point to it.

### Fixed

- A recording's sound no longer runs on past its picture when stopping takes a moment; it ends where Stop was pressed.
- The installer's details describe usee as its Store listing does, a free, open-source screen recorder and editor for Windows, instead of "Electron shell and React renderer for usee."

## [0.1.2] - 2026-11-22

### Added

- A Microsoft Store package of usee, built with each release; the Store signs it.

### Changed

- usee now runs on Electron 45.3.4, up from 44.9.3.
- The privacy policy covers the Microsoft Store package: where Windows keeps its files, and what uninstalling it removes.
- Releases are published as the latest release, no longer as pre-releases.

## [0.1.1] - 2026-11-20

### Added

- A privacy policy (PRIVACY.md), installed beside the app as PRIVACY.txt and summed up in Settings, under About.

### Fixed

- The welcome tour now plays its exit when it closes, and a tour closing a moment before can no longer close one opened straight after it from Settings.

## [0.1.0] - 2026-11-18

The first release: usee's first installer, built from the public source by GitHub Actions.

### Added

- Recording of a whole screen, one window or a drawn area, at 30 or 60 fps, with the microphone, after a three-second countdown.
- Automatic zoom on clicks and where the pointer rests, a camera that follows the pointer, and zooms of your own.
- 3D camera moves: a switch for the automatic camera, five presets, dragging to turn, and a lens setting.
- A smooth cursor with size, colour, click effects and a spotlight.
- Canvas styling: solid, gradient and blurred-recording backgrounds, padding, rounded corners, shadow, aspect ratios and motion blur.
- Annotations (words, arrows and boxes) and privacy blur.
- A timeline with split, trim, ripple delete, speed changes, undo and redo, and each clip's frames and waveform.
- MP4 export at 1080p30, 1080p60, 1440p30 and 4K30, with an FFmpeg runtime built from its official source.
- A welcome tour on the first start, a short intro as the window opens, and an icon drawn for every size Windows shows.
- A per-user Windows installer, not signed yet.

[Unreleased]: https://github.com/techuhat/usee/compare/v0.1.6...HEAD
[0.1.6]: https://github.com/techuhat/usee/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/techuhat/usee/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/techuhat/usee/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/techuhat/usee/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/techuhat/usee/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/techuhat/usee/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/techuhat/usee/releases/tag/v0.1.0
