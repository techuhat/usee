# ADR-021: All displays in one wide picture

- Status: Accepted
- Date: 2026-12-25
- Owner: the project owner, for [#9](https://github.com/techuhat/usee/issues/9). Maintained with the recorder host and the record card.

## Context

A recording could take one display, one window or an area of one display. Someone who works across two displays had to choose one of them. #9 asks for one video as wide as both.

Windows Graphics Capture has no picture of the whole desktop. It hands over each display on its own: at its own refresh rate, on its own thread, and only when something on it changes. Displays may differ in size and scale, stand at any height beside each other, and lie to the left of the primary one, where coordinates are negative.

## Decision

### One recording, one picture

All displays go into one video, each where Windows has it. A place that no display covers is black. Everything after the capture stays as it is: the project holds one recording, and the editor zooms, cuts and exports it like any other.

With two or more displays, the host lists one more, "All displays", with the rectangle around the others as its place and `isAll` set (protocol 1.6). It is recorded like a display. So there is no new kind of source, and the project format does not change: its `displayId` says `all-displays`. The record card offers it under Screen, last. The primary display remains what is chosen when nobody chooses.

An area still belongs to one display. The area picker is one window over one display, and Windows draws a window at one scale.

### The displays meet in the picture that stands

`AllDisplays` is a source like the others. It opens one capture for each display and hands on their pictures, each with its place in the whole. `StandingPicture`, which since ADR-020 puts a picture together from the parts that change, copies them there. Nothing is copied twice, and a display on which nothing changes costs nothing.

- **The first picture is whole.** It is handed on when every display has given one. A recording never begins with a display missing.
- **Each picture keeps its moment.** A recording at 60 pictures a second does not take 120 of two displays: the schedule of ADR-017 takes them at its rate, and one that is passed over is in the next, at most a frame later.
- **Every display keeps the place it had at the start.** One that is given a smaller resolution leaves black around it, and one that is given a larger one is cut off.
- **The recording ends when a display goes away**, as it does with one. What was recorded until then is saved.

The pointer is recorded over the whole rectangle. It is drawn at the scale of the primary display.

### Wide pictures are measured by their pixels

ADR-018 records at the source's own size if the encoder keeps up, or fits it into 1440p or 1080p. Two displays side by side, at 32:9, would be left with 1920 × 540 by that: a quarter of what the displays have, and too little to read. A picture wider than 12:5, or taller than 5:12, gets as many pixels as 4K, 1440p and 1080p have instead, with no side over 3840, which every graphics card that encodes H.264 at 4K takes. Two displays of 1920 × 1080 are recorded at 3840 × 1080, or at 2714 × 764 where the encoder is slow. A single display of 32:9 gains from this too.

An export does the same with a canvas wider than 12:5: 1080p gives 2716 × 764, 1440p gives 3620 × 1018 and 4K gives 3840 × 1080. The names of the sizes have always stood for how much of the picture is left to see.

## Alternatives

- **One video for each display.** The editor, the preview and the export play one picture at a time. They would all need to learn about two that run together, to give what one wide video gives without that. Someone who wants a file for each display can crop or zoom.
- **A window over the whole desktop**, copied by the older GDI calls. It is slow, misses the content of many programs, and would have none of ADR-017 or ADR-020.
- **A texture of our own for each picture of the whole.** With displays of 4K that is 16.6 million pixels to copy for each, whatever has changed.

## Consequences

- Of several displays, one's picture is copied into the picture that stands even when all of it changed. That of a display alone stands as it came (ADR-020).
- The synthetic source has a second screen, so tests record two of different sizes beside each other.
- Nobody has tried this with two real displays yet: the owner's laptop has one. Two captures by Windows, of two test windows in place of the displays, were compared with what the windows showed: 51 times, while both kept changing and, for half the time, were given other sizes. Every pixel was right.
