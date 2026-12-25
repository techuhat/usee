# Privacy policy

Effective 25 December 2026. This policy covers the usee app, its installer and its Microsoft Store package. It is short because usee collects nothing about you.

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

## What usee sends

Nothing. usee makes no network connections of its own: it has no account or sign-in, no telemetry or analytics, no crash reports, no ads and no automatic update checks. Your recordings are never uploaded anywhere.

## What stays on your computer

| What                        | Where                  | What it holds                                                                                                                                                                      |
| --------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recordings                  | `Videos\usee`          | One folder per recording: its video and sound, where the pointer moved and clicked, your edits, copies of the images you put behind it, and the recordings you added after its end |
| Recordings still being made | `%LOCALAPPDATA%\usee`  | Temporary files, until a recording becomes a project in `Videos\usee`                                                                                                              |
| Screenshots                 | `Pictures\usee`        | The pictures you take with the recording bar's Screenshot button while recording                                                                                                   |
| Settings                    | `%APPDATA%\usee`       | Your preferences, such as the frame rate, the looks new recordings start with and the export quality. No microphone and no folder are kept there                                   |
| Logs                        | `%APPDATA%\usee\logs`  | Technical events, to find what went wrong. They hold no pictures, sound, window titles or keystrokes, and show your user folder as `%USERPROFILE%`                                 |
| Exported videos             | Wherever you save them | The finished MP4 files                                                                                                                                                             |

If you installed usee from the Microsoft Store, Windows may keep its temporary files, settings and logs in a folder of usee's own instead, `%LOCALAPPDATA%\Packages\techuhat.Usee3DMotion-ScreenRecoder_4d2wyw171xb1c\LocalCache`; when the folders above already exist, for example from usee's installer, it uses them. Recordings are always in `Videos\usee`, and screenshots in `Pictures\usee`.

## What usee records, and when

- **Your screen** only after you start a recording and its countdown ends, and only what you chose: a screen, all of them, a window or an area. It stops when you stop it.
- **Your microphone** only when you pick one for a recording. The choice is never saved, so usee always opens without one.
- **What your computer plays** (system audio) only while you have it switched on: everything your speakers or headphones play, such as an app, a video or a call. It is off until you switch it on. usee remembers the switch, so it stays on for your next recordings until you switch it off, on the record card or in Settings.
- **The pointer** (where it moves, its clicks and its shape) only while Pointer is set to "Smooth, with effects", to draw the cursor in the editor. usee never reads what you type.
- **Window titles** appear in the window picker alone; they are never saved.

## Removing your data

Delete the folders in the table above. A single recording can also go from within usee: the Delete button beside it moves its folder to the Recycle Bin, where it stays until the bin is emptied. A recording you added to another one is in that one's folder as well, even after you undid adding it or cut it out again: to remove it for good, delete both. Uninstalling usee (Windows Settings, Apps, Installed apps) removes the app but keeps your recordings, settings and logs until you delete them yourself. Uninstalling the Microsoft Store version also removes its folder of its own; your recordings stay.

## Downloads and the website

usee is downloaded from GitHub, and its website is hosted on GitHub Pages, so visiting either is covered by [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). The website loads nothing from other sites and sets no cookies. Getting usee from the Microsoft Store is covered by [Microsoft's privacy statement](https://privacy.microsoft.com/privacystatement).

## Code signing

The Microsoft Store signs the usee it distributes. The installer on GitHub is not signed yet ([code signing policy](README.md#-code-signing-policy)). Signing involves no information about you.

## Changes and questions

Changes to this policy are made in the open, in this file's history on GitHub. Questions are welcome as an [issue](https://github.com/techuhat/usee/issues).
