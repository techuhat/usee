# ADR-022: A recording after another

- Status: Accepted
- Date: 2026-12-25
- Owner: the project owner, for [#11](https://github.com/techuhat/usee/issues/11). Maintained with the editor and the project files.

## Context

A project came from one recording and could never hold another. Someone who records a demo in two takes had to export both and join the videos elsewhere. The project format has allowed for more from the start: a project lists any number of recordings, and each clip names the one it plays.

## Decision

"Add recording" in the editor lists the other recordings. The one chosen goes after the end of the open one, on the same timeline.

- **It comes as it was edited**, with its cuts, speeds, zooms, blurs and annotations. It is that recording as it stands on disk; what is changed there later does not follow, and it stays in the list as it was.
- **The open recording decides how everything looks**: cursor, background, automatic zoom, frame rate and title. Automatic zooms that were turned off in the other recording stay off.
- **It is one step to undo.** The media stay in the project then, as an image taken off the background does, so that redo needs no file.

### One canvas

The first clip gives the video its shape, unless a shape was chosen in the Canvas panel. A recording of another shape is fitted into it whole and centred, and the background shows beside it. It is never stretched or cropped. Until now each picture brought its own shape to the preview, so the canvas would have changed in the middle of the video. An export already went by the first clip.

### One folder

A project is a folder that needs nothing outside itself (ADR-004). So the media of the other recording come into it: its video, its sound, its pointer stream, and the waveform and picture changes that were read from them.

- They come as hard links where the file system has them, which takes no time and no space however long the recording is. Media are never changed once they are recorded, so the two folders can share them. Deleting one recording leaves the other whole. Where links are not possible, the files are copied.
- A file that is already there is never replaced. If it is as large as the one that would come, it is that one, and the recording was here before. If it is not, nothing is joined.
- Both folders are found as every project is: directly inside the recordings folder, by their real paths, and each file inside them by a path that cannot leave them.

## Alternatives

- **Pointing to the other project's files.** Deleting or moving that recording would leave a hole in this one.
- **Recording the next take into the open project.** It is a second way to record, with everything that belongs to it, and does nothing for the takes that exist. Joining comes first; this can follow it.
- **A new project from two recordings.** It leaves a third entry in the list for what most people see as one video, and asks for a name.
- **Placing it anywhere, not only at the end.** Clips cannot be moved on the timeline yet. When they can, a joined recording moves like any clip.

## Consequences

- The manifest does not change: what a joined project holds, older versions of usee can open. Their preview changes the canvas at the join.
- In the preview, the picture stands still at the join until the next file has loaded.
- Each recording keeps its own pointer, so the cursor, the clicks and the automatic camera follow the right one.
- A project can hold media that no clip plays any more. Nothing removes them yet.
