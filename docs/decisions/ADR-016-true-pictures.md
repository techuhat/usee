# ADR-016: Pictures as the screen shows them

- Status: Accepted
- Date: 2026-12-23
- Owner: the project owner, who reported on 2026-12-23 that text in recordings turns blue, and before that yellow, and asked for recordings as good as the screen. Maintained with the recorder host.

## Context

Between the screen and the file, a picture went through three steps the host did not control: the graphics driver scaled it down, Media Foundation's sink writer turned its colours into the encoder's, and the encoder chose how many bits to give it. The host now measures what they do. On the development machine, a drawn page of text went in and was compared with what Chromium shows of the file; nothing of the owner's screen was recorded.

- **Colour came from every second column.** Video keeps one colour for each square of four pixels. ClearType draws a letter's stem with a reddish left edge and a bluish right edge, which add up to grey in the eye. The converter read the colour of each square from its even column alone, so a stem kept one of its two edges: strongly blue were 1.4 % of the pixels of a text page, strongly yellow 1.8 %. Which of the two depended on the column a stem starts on.
- **Scaling took one pixel of four.** Going from 3840 × 2160 to 1080p, the driver's video processor kept every second pixel of every second row. Thin strokes broke.
- **The file did not say which colours it holds.** A player then guesses, and Chromium takes BT.601 for fewer than 720 lines. A small window showed in colours that were not its own.
- **The encoder kept to a bitrate.** A new page got no more bits than any other picture, so it started blurred, at about 20 dB for a page of small print, and sharpened over the next pictures. A page that stood still got as many, 25 Mbps of which more than half was padding.

## Decision

### The host converts the pictures itself

Pixel shaders of the host's own (`src/encode/picture_converter.hlsl`) draw the captured picture into the encoder's texture. They keep the recorded region (ADR-009), average every pixel of the screen that an output pixel stands for, by the area it covers, and write BT.709 video-range NV12. A colour comes from the 4 × 4 pixels around the middle of its square, weighed 1 3 3 1 both ways, so the two edges of a stem cancel out wherever it starts. The middle is where Chromium, and so the preview and export, takes a colour to be.

- They read the texture Windows hands out. Before, each picture was first copied whole into the host's own.
- A captured picture carries a lease on its texture. The host holds the newest one for as long as the screen stands still, and the others go back to Windows at once.
- The build compiles the shaders with `fxc` from the Windows SDK and puts them in the executable. Nothing is compiled on the user's computer.

### The file says which colours it holds

Both ends of the encoder are told BT.709 and video range, which writes a `colr` box into the MP4. Joining the segments keeps it.

### The encoder keeps to a quality

The rate control is `eAVEncCommonRateControlMode_Quality` with a quantization of 18 (`CODECAPI_AVEncVideoEncodeQP`). Every hardware encoder Windows certifies has to support it, and 18 means the same to each. The other setting, a quality in percent, is turned into a quantization as each vendor sees fit.

| 1080p at 60 fps, on the development machine's hardware encoder | Kept to a bitrate | Quantization 18 | 20       | 22       |
| -------------------------------------------------------------- | ----------------- | --------------- | -------- | -------- |
| First picture of a new page                                    | 32 dB             | 46 dB           | 44 dB    | 43 dB    |
| Film-like picture in motion                                    | 26.6 Mbps         | 10.8 Mbps       | 9.0 Mbps | 7.3 Mbps |
| Text that scrolls by whole pixels                              | 24.0 Mbps         | 3.3 Mbps        | 3.0 Mbps | 2.7 Mbps |
| A page that stands still, each picture                         | 52 KB             | 82 bytes        |          |          |

18 is where text can no longer be told from the original. 20 would save a tenth, a fifth for film, but an export encodes every picture once more, and what the recording lost is lost there too.

No picture is coded after a later one (`CODECAPI_AVEncMPVDefaultBPictureCount` is 0): Windows' software encoder did so by default, and showed everything a frame late.

## Alternatives

- **Setting up the driver's converter better.** Its options choose the colour space and where colours sit, not how many pixels it reads.
- **Keeping a colour for every pixel (4:4:4).** Few hardware encoders write it and fewer players read it.
- **A quality with a cap on the bitrate.** Not every encoder honours one, and where it did the first picture of a page would blur again.

## Consequences

| Text as Chromium shows it           | Strongly blue pixels | Strongly yellow pixels | Brightness, against the screen |
| ----------------------------------- | -------------------- | ---------------------- | ------------------------------ |
| 1080p screen, before                | 1.4 %                | 1.8 %                  | 44 dB                          |
| 1080p screen, now                   | none                 | none                   | 47 dB                          |
| 4K screen recorded at 1080p, before | 0.7 %                | 0.8 %                  | 20 dB                          |
| 4K screen recorded at 1080p, now    | none                 | none                   | 48 dB                          |

- One second of a page of text took 3.1 MB and takes 0.3 MB.
- A recording takes the space its picture needs. Text and still pages need little. A game or a film needs more than before, and there is no limit: a screen full of noise, the worst there is, reached 228 Mbps.
- Text that scrolls between the pixels of the recording costs far more than text that scrolls by whole ones, as every picture of it is drawn anew. A page of small print on a 4K screen, moved by 13 of its rows a picture, which are six and a half of a 1080p recording, takes 124 Mbps for as long as it moves (measured on 2026-12-24).
- A letter's coloured fringes are not kept, as one colour for four pixels cannot hold them. The letter shows in the grey they add up to.
- A screenshot while recording is now taken from the captured picture, at the screen's own resolution, where it had the video's. A 4K one takes 0.4 s to write on the development machine, and the host answers no other request meanwhile.
- Without a usable GPU the host falls back to Windows' software device. On the development machine that one refused the video flag the host asked every device for, so the fallback did not start; the host no longer asks it for one.
- Projects and the protocol stay as they are. Recordings made before keep the colours they were recorded with.

Native tests compare the converter with the formula pixel by pixel, on the GPU and on Windows' software device, at several scales, for a region and for a window that has shrunk. They record pages and check what comes back: the colours and their label, before and after joining the segments, each picture at its own time, the first picture of a page sharp, and a still page that takes next to nothing. `tests/e2e/export-color.spec.ts` compares an export with its recording for a screen and for a window of 600 lines.
