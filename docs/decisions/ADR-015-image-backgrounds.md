# ADR-015: Image backgrounds

- Status: Accepted
- Date: 2026-12-22
- Owner: the project owner; next in the build order (docs/roadmap.md, "Order"). Maintained with the editor's canvas.

## Context

The canvas behind the picture can be a colour, a gradient or the recording itself, blurred. A wallpaper or a brand image is the usual choice in other editors, and the parts for one were half there: the format has had an `image` background since version 6 and the compositor drew one when given its bitmap. But a project could not hold an image, the Canvas panel did not offer one and export refused it.

An image is also the first file a user brings into a project. Everything in a project so far was recorded by usee itself, so this decides how a file from outside comes in.

## Decision

### Choosing an image

"Choose image" in the Canvas panel opens Windows' own file dialog, in the main process. The renderer asks for it without naming a file, and gets back the project with the image behind the picture, or nothing when the user cancels. No path crosses IPC in either direction. If another project has been opened by the time the user chooses, the choice is dropped.

usee takes PNG, JPEG and WebP. Main tells the type and the size from the file's own bytes, never from its name, and does not decode it. It refuses:

- a file over 50 MB;
- a picture of more than 67,108,864 pixels (8192 × 8192), which takes 256 MB once decoded, or with a side over 16,384;
- a JPEG with a marker before its frame that is reserved or has no length. Chromium's decoder reads on right behind one. A reader that takes the next bytes for a length skips them instead, so a file could show main a small frame and the decoder a huge one.

The same check runs again whenever main hands an image of a project to the renderer: a project folder can come from someone else, and nothing says that its image was ever chosen here.

### In the project

- Main copies the bytes as they are into `media/originals/images/`, named after the SHA-256 of the contents. The project then depends on nothing outside its folder, and choosing the same picture again adds nothing.
- The project gets an `image` asset: an ID made from the same hash, `createdAtUs` and `relativePath`. It has no duration, and no width or height: a JPEG can say in its metadata that it is to be turned, so its header does not give the size it shows at. No clip can play it.
- An `image` background names its asset and may carry a `blur`, 0-0.15 of the output's smaller side as for the blurred recording. Absent or 0 is sharp.
- The manifest moves to version 12. Both additions are optional, so the migration from 11 only changes the version, and an older build refuses the project instead of failing on an asset it does not know.

Bringing an image in is not an edit: it takes no undo step and goes into every snapshot of the history, as generated camera tracks do. Showing it is an ordinary canvas edit. So undo takes the image off the canvas but not out of the project, and no step of the history can name an image the project does not have. A canvas edit that names an image outside the project is refused.

### Drawing

Preview and export load the image the same way, from `app://media` like the recording, and turn it as its metadata says. An image with more than twice the pixels needed to cover the largest output, 3840 × 2160, is reduced to that once; below that, reducing would save little. It then covers the canvas, centred, its overflow cropped. The see-through parts of a PNG or WebP show the default background's dark blue.

The covered image, blurred or not, is drawn once for each output size and blur and then copied behind every frame. A blur filter fades at a picture's edges, which would darken the canvas there. So the image is drawn twice under the same filter: first enlarged past the edges, then at its own scale. The picture therefore does not zoom as the blur changes.

An export's plan names the image asset. Preparing an export fails when the project does not have it, and an export whose image cannot be loaded fails instead of showing another background.

## Privacy and security review

- usee reads one file, the one the user picks in Windows' dialog, and only then. Nothing leaves the computer.
- The file is untrusted. Main bounds how much it reads, checks the type and size in the bytes, and never decodes the picture. Decoding is left to the sandboxed renderer, with Chromium's own decoders, as for the recording. The size limit is there for a small file that unpacks into a huge picture.
- The copy's name comes from its hash and its type, never from the user's file name, so a name can neither leave the project's folder nor end up in the project or the logs.
- The copy keeps what the file holds besides the picture, such as where a photo was taken, so it is in the project's folder if the user shares that. An exported video holds only the pixels.
- The media server serves images only for the open project or a running export, under the same per-project token and by the asset's ID, with a content type from its own list. One that fails the check above is not found. The Canvas panel shows its swatches from there too, so the page's `img-src` allows `app://media`.

## Benchmark and maintenance

An image background costs one copy of a prepared canvas per frame, less than the blurred recording, which is blurred for every frame. Measured on 2026-12-22 with a 3840 × 2160 JPEG behind a recording of about 2 s, an export took as long as with a plain colour at 1080p30 (7 s), and at 4K30 20.3 s sharp and 21.0 s blurred against 19.4 s. No new budget. The editor's maintainer owns it with the rest of the canvas.

Tests cover each layer:

- unit tests for the size and type read from PNG, JPEG and WebP bytes, damaged and oversized files, the import, the history, the migration, the plan and the drawing;
- an end-to-end test that chooses an image in a stubbed dialog, checks the preview's pixels sharp and blurred, undoes, reopens the project and refuses a file that is not a picture;
- an end-to-end export whose finished video shows the image behind the picture.

## Consequences

- A recording can sit on any picture the user has, sharp or blurred, the same in preview and export.
- An image stays in its project once added; there is no way to remove one yet, only to stop showing it.
- The looks new recordings start with cannot use an image, since a default has no project to hold it.
- The image is always centred. Moving or scaling it, wallpapers that come with usee, and GIF, AVIF or HEIC files are left for later.
