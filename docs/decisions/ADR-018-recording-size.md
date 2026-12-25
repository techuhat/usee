# ADR-018: A recording as large as the computer keeps up with

- Status: Accepted. Since 2026-12-25 a computer without a hardware encoder also takes at most 30 pictures a second ([ADR-020](ADR-020-only-what-changes.md)), and a picture much wider than a screen gets as many pixels as each of these sizes has, instead of being fitted into it ([ADR-021](ADR-021-all-displays.md)).
- Date: 2026-12-24
- Owner: the project owner, who asked on 2026-12-23 for recordings as good as the screen. Maintained with the recorder host.

## Context

Every recording was scaled down to fit 1920 × 1080, because the development machine cannot encode 3840 × 2160 at 60 fps (docs/performance-budget.md). The limit held for every computer, though most encode more than that one does, and for every frame rate, though 30 fps leaves an encoder twice the time.

It costs the most where the editor zooms in. At 2× a 1080p export shows a quarter of the picture: 960 × 540 pixels of a 1080p recording, 1280 × 720 of a 1440p one, and all of its own 1920 × 1080 of a 4K one.

A picture that stands was measured against a frame that lies: a display turned upright, 1080 × 1920, was recorded at 606 × 1080, less than a third of its pixels.

## Decision

A recording has the first of these sizes that the computer keeps up with, and is never larger than its source:

1. what fits 3840 × 2160,
2. what fits 2560 × 1440,
3. what fits 1920 × 1080, which is taken without asking.

For a source taller than it is wide the frames stand too.

Whether a computer keeps up is asked of its encoder. Every hardware encoder certified for Windows says how many macroblocks, squares of 16 × 16 pixels, it processes in a second (`MF_VIDEO_MAX_MB_PER_SEC`). The host asks the encoder of the graphics card it captures on, once, when a recording starts, and takes a size only if the encoder says **twice** what the size and the frame rate need. An encoder that does not say is given 1080p, and so is a computer without a hardware encoder.

Twice, because the encoder says what it does at its best. The development machine's says 972,000 a second, which is exactly 4K at 30 fps. Measured there with a window of 3840 × 2160 that changes at every refresh, on mains and on battery power, as pictures a second in the recording:

| Recorded at     | Of what the encoder says | Nothing else runs | Processor busy | Graphics busy too |
| --------------- | ------------------------ | ----------------- | -------------- | ----------------- |
| 1080p at 60 fps | 50 %                     | 58 to 59          | 54 to 56       | 51 to 55          |
| 1440p at 60 fps | 89 %                     | 37 to 58          | 34 to 40       | 33 to 44          |
| 4K at 30 fps    | 100 %                    | 27 to 28          |                | 27                |
| 1080p at 30 fps | 25 %                     | 30                | 29             | 30                |
| 1440p at 30 fps | 44 %                     | 29                | 29             | 29                |

At 1440p and 60 fps two pictures in five were lost as soon as a program kept the processor busy, and the cursor was off its picture at a third of all moments. A cursor that keeps its place is worth more than pixels, so a size that is only just possible is not taken.

## Alternatives

- **A setting.** It asks a question most people cannot answer before they have lost a recording to it.
- **Trying each size for a moment before recording.** It says more than the encoder does, but holds up every start, and what else will run is still unknown.
- **Starting large and going down when pictures are lost.** The segments of a recording are joined without encoding them again, so they have to be of one size.
- **Recording in HEVC or AV1.** Fewer bytes, but not faster on the encoders that matter here, and fewer computers can edit it.

## Consequences

- On the owner's laptop 60 fps stays at 1080p, and 30 fps now gives 1440p. A computer whose encoder says more gets 1440p or 4K at 60 fps.
- Windows, regions and small displays keep their own size, as before, now up to 4K where the encoder allows it.
- The editor plays and exports a 1440p recording as it does a 1080p one: on the owner's laptop, on battery power, a 7-second recording was exported to 1080p in 16.7 s, where the 1080p one took 14.5 s.
- A larger recording takes more space. A still page costs next to nothing at any size (ADR-016).
- Exports keep the size their preset names.
- Projects and the protocol stay as they are: the journal has always named the size.
