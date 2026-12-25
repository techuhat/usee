<div align="center">

<img src="docs/images/usee-mark.svg" width="88" height="88" alt="">

# usee

**Free, open-source screen recorder and editor for Windows**

Record your screen and get a video that looks edited: usee zooms in where you click,<br>
smooths the cursor, moves the camera in 3D and sets the picture on a background.<br>
Built for developers who record demos, tutorials and the bug that stops happening once someone watches.

[![CI](https://github.com/techuhat/usee/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/techuhat/usee/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/techuhat/usee?include_prereleases&label=release&color=ffb23e&labelColor=171717)](https://github.com/techuhat/usee/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-ececec?labelColor=171717)](LICENSE)
[![Windows 10 and 11](https://img.shields.io/badge/Windows-10_%7C_11-ececec?labelColor=171717)](#-build-and-run)
[![Pull requests welcome](https://img.shields.io/badge/PRs-welcome-ececec?labelColor=171717)](CONTRIBUTING.md)

</div>

![The usee editor: a recording of a deploy page, turned in 3D toward the button the cursor is on, over a coral background; the 3D camera panel with its five moves; and the timeline with its zooms, blur, text and arrow](docs/images/editor.png)

<p align="center"><sub>A made-up deploy page. No production was harmed.</sub></p>

## ⬇️ Download

**[Download the installer](https://github.com/techuhat/usee/releases/latest)** (`usee-<version>-setup.exe`, from the latest release), or get usee from the Microsoft Store. It is the same app, for Windows 10 (version 2004 or later) and Windows 11, x64. The website, [techuhat.github.io/usee](https://techuhat.github.io/usee/), shows it moving.

<a href="https://apps.microsoft.com/detail/9n7gb8ld2g62?mode=direct"><img src="https://get.microsoft.com/images/en-us%20dark.svg" width="200" alt="Get it from Microsoft"></a>

|              | Installer from GitHub                                    | Microsoft Store                                   |
| ------------ | -------------------------------------------------------- | ------------------------------------------------- |
| New versions | At once                                                  | A little later, once Microsoft has looked at them |
| Updates      | You fetch them, like in the good old days                | By itself                                         |
| SmartScreen  | Warns the first time: **More info**, then **Run anyway** | Says nothing, as the Store signs usee             |
| Installs     | For your user alone, with no administrator rights        | The same                                          |

> [!NOTE]
> The installer on GitHub is not signed yet, which is what SmartScreen is asking about. The [code signing policy](#-code-signing-policy) says how signed releases will be made.

## 🎬 What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <b>🎥 Record</b><br>
      A screen, all of them at once in one wide video, a window or an area you draw, at 30 or 60 fps, with your microphone and the sound your computer plays. As large as your screen, up to 4K, where your graphics card keeps up. A small bar that stays out of the recording pauses it, takes screenshots and stops it (so do the tray and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F10</kbd>).
    </td>
    <td width="50%" valign="top">
      <b>🔍 Auto zoom</b><br>
      Zooms in on clicks and where the pointer rests, then follows the pointer while zoomed. Add your own zooms and set their depth, position and timing. Your viewers can finally read the 11-pixel text in your terminal.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>🧊 3D camera</b><br>
      One switch turns the picture toward each action. Or pick a move (push in, pull out, tilt up, swing, orbit) and drag the picture to turn it your way.
    </td>
    <td valign="top">
      <b>🖱️ Smooth cursor</b><br>
      Smooth movement that stays on the real pointer, in the size and colour you choose, with a click effect (ripple, pulse, ring or bounce) and a spotlight. A highlight shows viewers where it is: a circle, or a line to read along, for explaining error messages to people who closed them.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>🎨 Canvas</b><br>
      Eleven plain backgrounds from chalk to black, any colour of your own, your own image, or the recording itself, blurred. Padding, rounded corners, shadow, aspect ratios and motion blur.
    </td>
    <td valign="top">
      <b>✏️ Annotations</b><br>
      Words, arrows and boxes over the video, and blur, as a rectangle, an ellipse or a polygon, for anything private and for the <code>.env</code> you never opened.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>✂️ Timeline</b><br>
      Split, trim, ripple-delete, change speed from 0.25× to 4×, and put another recording after the end, with undo and redo. Each clip shows its frames and its waveform. <kbd>Ctrl</kbd>+<kbd>Z</kbd> works here, unlike in production.
    </td>
    <td valign="top">
      <b>📦 Export</b><br>
      MP4 at 1080p30, 1080p60, 1440p30 or 4K30, encoded by Windows' own H.264 encoder, on the graphics card when it can. It keeps its speed behind other windows, so you can go back to looking busy.
    </td>
  </tr>
</table>

## 🔒 Private by design

Screen recordings show a lot, so usee keeps them with you.

- Recordings stay on your computer. There is no account, no cloud upload and no telemetry. usee could not sell your data if it wanted to: it does not have it.
- The microphone is chosen for each recording and never remembered.
- usee records where the pointer moves and clicks, to draw the cursor. It never reads keystrokes.
- Window titles appear only in the window picker. Logs and project files name a window by an ID, and logs hide your user folder.

The [privacy policy](PRIVACY.md) has the details: what is kept, where, and how to remove it.

## 🧰 Build and run

| You need                  | Version                                    |
| ------------------------- | ------------------------------------------ |
| Windows                   | 10 (version 2004 or later) or 11, x64      |
| Node.js                   | 22.13 or newer, with npm 10 or newer       |
| Visual Studio Build Tools | 2019 16.11 or newer, with the C++ workload |
| Windows SDK               | 10.0.22000 or newer                        |

```powershell
git clone https://github.com/techuhat/usee.git
cd usee
npm install            # pinned dependencies and Electron
npm run build:native   # the C++ recorder host, with its tests: time for chai
npm run dev            # starts usee in development mode
```

> [!IMPORTANT]
> Export needs an FFmpeg runtime built from FFmpeg's own source with MSYS2: `npm run build:ffmpeg -- --sources <dir> --msys2 <msys64>`. Without it, usee records and edits but does not export. [ADR-008](docs/decisions/ADR-008-ffmpeg-licensing.md) explains the build and why it is done this way.

`npm run package` builds an installer into `build/release/`. It is unsigned for now, and export stays off in it until a reviewed FFmpeg runtime is part of the build ([docs/release.md](docs/release.md)).

## 🗺️ Roadmap

Coming next, in this order: more annotations (shapes, callouts, a magnifier, spotlights, motion), cursor styles and click sounds, per-clip volume and background music, GIF, however you pronounce it, and more export sizes, and named presets.

Webcam, captions, noise reduction and anything that reads keystrokes each wait for a privacy and licence review first. [docs/roadmap.md](docs/roadmap.md) lists every feature and where it stands.

## 🧩 How it is built

```mermaid
flowchart LR
  editor["🖥️ Editor<br/>React + WebGL"] -->|typed IPC| main["⚙️ Electron main"]
  main -->|named pipe| host["🎥 Recorder host<br/>C++20 + WinRT"]
  host --> project[("📁 Project<br/>.screenproj")]
  main <--> project
  main -->|frames| ffmpeg["🎞️ FFmpeg"] --> mp4["MP4"]

  classDef app fill:#212121,stroke:#a9a9a9,color:#f3f3f3
  classDef native fill:#212121,stroke:#ffb23e,color:#f3f3f3
  classDef store fill:#ececea,stroke:#a9a9a9,color:#141414
  classDef out fill:#d93223,stroke:#d93223,color:#ffffff
  class editor,main app
  class host,ffmpeg native
  class project store
  class mp4 out
```

The Electron app holds the interface, the editing and the export. Capture runs in its own C++ process, the recorder host, which uses Windows Graphics Capture, WASAPI and Media Foundation and talks to the app over an authenticated named pipe. To export, the editor composes every frame and the app hands it to FFmpeg. [docs/architecture.md](docs/architecture.md) has the full picture, and [docs/](docs) holds the specification and the decision records.

## 🤝 Contributing

> **If I can't get to it, git to it.**

usee has one maintainer and a finite number of evenings. If an update runs late, or a bug you know by name is still open, don't wait for me: fix it and send the pull request. For once, `git blame` will say something nice about you.

It works, too. [BrannonKing](https://github.com/BrannonKing) opened [four issues](https://github.com/techuhat/usee/issues?q=is%3Aissue+author%3ABrannonKing) in one hour, one of them with its cause and its fix. All four are in usee now: sound that stays with its clip, a Delete button, all screens at once, and one recording after another.

- **Good for an evening:** a button that shows an exported video in its folder, or anything else [CONTRIBUTING.md](CONTRIBUTING.md#good-places-to-start) lists as small.
- **Good for more than one:** faster exports, or what the [roadmap](docs/roadmap.md) marks **Next**.
- **Good without any code:** usee was made and measured on one laptop, with AMD graphics and one screen. If yours is different, try usee on it and say what happened. If you have two screens, [record them both](https://github.com/techuhat/usee/issues/9): so far only made-up ones have been.

[CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the checks to run. Questions and ideas go to [Discussions](https://github.com/techuhat/usee/discussions), and [GitHub Sponsors](https://github.com/sponsors/techuhat) pays for the chai the C++ build needs, with a little more sugar than usual. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## 🔏 Code signing policy

The Microsoft Store signs the usee it distributes. The installer on GitHub is not signed yet ([docs/release.md](docs/release.md#signing) says what signing waits for). Once it is, signing follows this policy:

- **Builds.** Every signed file is built by [`release.yml`](.github/workflows/release.yml) on GitHub Actions from this repository's public source, and each release is approved by hand before it is signed. Only usee's own files are signed: the installer, `usee.exe` and the recorder host. `ffmpeg.exe`, built from FFmpeg's official source by the same workflow, ships unsigned inside the signed installer.
- **Team roles.** Committers and reviewers: [techuhat](https://github.com/techuhat). Approvers, who approve every signing request: [techuhat](https://github.com/techuhat). Changes from anyone else are reviewed before they are merged.
- **Privacy.** This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it ([privacy policy](PRIVACY.md)).

## 🛡️ Security

Found a vulnerability? Please report it privately, as [SECURITY.md](SECURITY.md) describes, not in a public issue.

## 📄 License

usee is free software under the [MIT License](LICENSE): anyone may use, change and share it, for any purpose.

usee exports with [FFmpeg](https://ffmpeg.org), licensed under the [LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html) or later and built from its official source ([ffmpeg-9.0.2.tar.xz](https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz)) without GPL or non-free parts, as [ADR-008](docs/decisions/ADR-008-ffmpeg-licensing.md) records; each release carries that source beside its installer. The app also includes Electron and Chromium, and React, react-dom, scheduler, zustand and zod, under their own licences, which ship with it.
