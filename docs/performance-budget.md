# Performance architecture and budgets

## Principles

Large media must stay on disk or GPU memory until needed. Processes communicate control data, not frames. The renderer remains responsive because encoding, FFmpeg, project migration, proxy generation, and analysis are outside its event loop.

## Initial measurable gates

These are release gates to be calibrated on named reference hardware during the recording vertical slice—not promises before profiling.

| Scenario                                  | Metric                                   | Gate                                                                            |
| ----------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------- |
| Idle, empty project                       | Renderer responsiveness / memory         | Establish baseline and prevent regression beyond agreed percentage              |
| 1080p 60 FPS screen + mic + system audio  | Dropped-frame and A/V drift metrics      | Meet product quality target over a 30-minute reference run                      |
| 1440p/4K capture                          | Bounded queues and process stability     | No unbounded memory growth; explicit fallback if hardware cannot sustain target |
| Long session                              | Recovery durability                      | Valid prior segments recover after forced host termination                      |
| Timeline interaction under background job | Input-to-paint latency                   | UI remains interactive; job priority throttles when necessary                   |
| Export                                    | UI responsiveness and output correctness | Main/renderer never block; result passes probe/quality validation               |

Exact numerical budgets are established after representative hardware benchmarking, then versioned in this document and enforced in CI/lab dashboards. Premature fixed numbers would be false precision.

## Phase 1 baseline (2026-10-17)

Reference machine: AMD Ryzen 3 3250U (2 cores, 4 threads), Radeon Vega 3 integrated GPU with its hardware H.264 encoder, 14 GB RAM, one 3840×2160 display at 60 Hz with 200% scaling. Each run recorded a mostly static desktop for about 60 seconds; motion-heavy content still needs measuring.

| Run                           | Encoded size | Frames encoded / dropped    | Host CPU (whole machine) | Host peak memory |
| ----------------------------- | ------------ | --------------------------- | ------------------------ | ---------------- |
| Native 4K at 60 fps           | 3840×2160    | 202 / 3,635 (94.7% dropped) | 12.9%                    | 309 MB           |
| GPU-scaled to 1080p at 60 fps | 1920×1080    | 3,744 / 14 (0.37% dropped)  | 15.9%                    | 93 MB            |

Native 4K at 60 fps is beyond this hardware, so the host scales any display larger than 1920×1080 down on the GPU's video engine before encoding. That is the explicit fallback the 1440p/4K gate requires. Memory stayed flat in both runs: the overload policy drops late ticks instead of queueing them. A 10-second run with the microphone kept audio and video within 70 ms of each other, with no discontinuities.

Since 2026-12-23 the host scales with shaders of its own in place of the video engine, and the encoder keeps to a quality instead of a bitrate: it had averaged about 25 Mbps against a 12.4 Mbps target, more than half of it padding on a still page (ADR-016). On the same machine a page of text now takes about 1 Mbps while it stands still, 3.3 Mbps while it scrolls by whole pixels and 10.8 Mbps for a film-like picture, all at 1080p and 60 fps, and converting and encoding run at about 110 pictures a second.

Since the same day the host records each picture once, at its own time, in place of a grid of frames (ADR-017, which has the full table). A window of 3840×2160 that changes at every refresh gave the file 58 pictures a second in place of 25, on 34% of one core in place of 78%, with 424 MB of memory in place of 479 MB, graphics memory included; one of 1920×1080 took 195 MB in place of 303 MB.

Since 2026-12-24 a recording is no longer held to 1080p: it is as large as its source, up to 4K, if the graphics card's encoder says it processes twice what that takes, and otherwise 1440p or 1080p (ADR-018, which has the measurements). On this machine that is 1080p at 60 fps and 1440p at 30 fps.

Since the same day exports keep to a quality too (ADR-019). A minute of a made-up tutorial at 1080p and 60 fps takes 66 MB in place of 93 MB: about 1 Mbps while a page stands still, 50 Mbps while the camera zooms. Encoding takes no longer than before.

Since 2026-12-25 a recording costs what changes on the screen (ADR-020, which has the measurements). While 80 × 80 pixels of a 4K window change 60 times a second, usee takes 5 % of the graphics card's 3D engine in place of 28 %, and Windows 2 % in place of 19 %. Nothing of usee's own moves while it records, so a page that stands still leaves the computer alone. Without a hardware encoder a recording takes at most 30 pictures a second: on this machine's processor 1080p takes 80 % of a core at that rate, and 161 % at 60.

At rest, measured on 2026-12-24 on this machine with a build that is not packaged, usee takes next to nothing: Home 0.7 % of one core and 270 MB over Electron's four processes, the recorder host 2 MB until the first recording and 48 MB after it. The editor is busy for some twenty seconds after a recording opens, while it reads the picture, and then takes 0.1 %. Opening and closing it six times left no more memory in use than the first time.

A start takes 1.7 s to the first picture and 2.7 s to a record button that can be pressed, once the recorder host has started and listed the screens and windows (the median of 14 starts, not packaged; a cold one took 8 s). An Electron app with an empty page takes 1.3 s here. Starting the host with the window, before the page asks for it, brought the button forward by 0.4 s and held the window back by as much, so the host still starts when it is asked. usee closes in 0.8 s.

An export no longer slows down behind another window (2026-12-24). 120 pictures at 1080p took 20 to 64 s in a minimized window while two busy programs ran in front, and take 12 s now; with nothing else running 13 s became 11. The page that draws them had been on Windows' lowest priority (docs/rendering-pipeline.md).

Open: the 30-minute soak and A/V drift runs are still to do.

## Design choices that protect performance

- GPU-resident WGC/D3D11 capture and hardware encode where safe; capability-probe plus software fallback.
- Segmented streaming writers, bounded queues, and explicit overload policy rather than unbounded buffering.
- Proxy media, thumbnails, waveforms, cursor derivations, and analysis run as cancellable background jobs.
- Immutable project snapshots and structured render plans avoid repeated graph walking on the UI thread.
- Resource manager limits concurrent decode/export jobs and releases GPU/encoder handles deterministically.
- Media metadata is indexed; project open does not eagerly decode every asset.

## Observability

Record only safe performance telemetry locally: capture FPS, drops, queue depth, audio drift, encoder name/fallback reason, render stage duration, disk throughput category, memory high-water mark, and correlation IDs. Add opt-in upload only after a privacy and product review.
