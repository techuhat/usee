# ADR-019: An export keeps one quality throughout

- Status: Accepted
- Date: 2026-12-24
- Owner: the project owner, who asked on 2026-12-23 for the quality of the real screen. Maintained with the FFmpeg adapter.

## Context

Since ADR-016 a recording keeps to a quality, but its export still kept to a bitrate: 8 Mbps for 1080p at 30 fps, 12.4 Mbps at 60 fps. That was chosen so that no graphics card would ignore the number (docs/development-phases.md, Phase 5).

Measured on the development machine with made-up pages of text, encoded exactly as the export worker does, a bitrate spends its bits in the wrong places:

- **A page that stands still took all of it.** After its first pictures nothing is left to say, so the encoder filled up the rest.
- **Whatever moved got no more.** Each zoom of the camera, each scroll and each new page came out smeared, and coloured text grey, until the encoder caught up. Those are the moments an edited recording is made of.

## Decision

Every picture of an export has the same quality, with every preset and on every encoder: a quantization of 20.

FFmpeg's Media Foundation encoder is given `-rate_control quality` and the quality twice, as `-global_quality 20` (`CODECAPI_AVEncVideoEncodeQP`) and as `-quality 80` (`CODECAPI_AVEncCommonQuality`). It passes both on and skips what the encoder refuses. The development machine's graphics card goes by the first. Windows' software encoder refuses it, as FFmpeg hands it over in another type than Windows documents, and goes by the second, which gives the same size and the same quality within 2 dB.

The preset's bitrate stays in the command, for an encoder that knows no quality at all.

Key frames are two seconds apart. Both encoders set one every 30 pictures by themselves, half a second at 60 fps, and on a page that stands still key frames are nearly all there is to store.

| 1080p at 60 fps, on the development machine's hardware encoder   | Kept to 12.4 Mbps | Quantization 20 | 22        | 24        |
| ---------------------------------------------------------------- | ----------------- | --------------- | --------- | --------- |
| First picture of a new page, its worst part                      | 19 dB             | 36 dB           | 37 dB     | 36 dB     |
| The camera zooms over a page: its worst part, and the middle one | 20, 33 dB         | 36, 44 dB       | 36, 42 dB | 35, 41 dB |
| A page scrolls: its worst part, and the middle one               | 24, 29 dB         | 38, 45 dB       | 38, 43 dB | 37, 42 dB |
| A usual tutorial, a minute of it                                 | 93 MB             | 66 MB           | 55 MB     |           |

A part is a tile of 160 × 90 pixels with something in it, compared in brightness with what went in. The tutorial is 20 made-up seconds: pages that stand while a pointer moves over them, one zoom in and out, a pan, a scroll and a new page.

20 and not 22, which would save a sixth: an export is mostly uploaded, and the site encodes it once more. 18, as in the recording, would add as much again for a difference that no longer shows.

## Alternatives

- **A higher bitrate.** It would have to be 50 Mbps to hold a zoom, and a page that stands still would take that too.
- **A bitrate that may rise to a peak.** With 12.4 Mbps on average and 50 at most, half of a zoom's pictures had less than 38 dB, where the quality gives 45, and the graphics card's encoder still started a new page blurred, at 31 dB.
- **Asking the user.** The export dialog names sizes and frame rates, which people know. Those who need a smaller file choose a smaller one.

## Consequences

- An export looks like its preview while the camera moves, not only once it rests.
- A file's size follows from what is in it. The tutorial above takes 45 MB a minute at 1080p and 30 fps, where it took 60. One that zooms and scrolls all the time takes up to four times what it did, and there is no limit.
- What Intel's and NVIDIA's encoders make of the two numbers is not measured. If one took only the percentage, and by a scale of its own, its files would be larger or smaller than here, and even throughout all the same.
- `tests/integration/ffmpeg-export.test.ts` exports two pages of small print through the real encoder: the second gets the room it needs in its first picture, and both take next to nothing once they stand.
