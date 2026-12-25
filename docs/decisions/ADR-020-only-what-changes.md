# ADR-020: A recording costs what changes on the screen

- Status: Accepted
- Date: 2026-12-25
- Owner: the project owner, who asked on 2026-12-25 for usee to be light while it records, on slow laptops as on fast ones. Maintained with the recorder host and the recording bar.

## Context

The computer felt slow while usee recorded. Since ADR-017 nothing is encoded while nothing changes, so a page that stands still should have cost next to nothing. On the owner's laptop, a small one (docs/performance-budget.md), four things kept the computer busy all the same:

- **Something always changed.** The red light of the recording bar faded in and out without end. For that, Windows draws the screen again at each of its 60 refreshes a second and hands out a picture of it, and usee converted and encoded every one. The bar itself is left out of recordings (ADR-014), so all of these pictures were the same: between 20 % and 66 % of those in the owner's recordings.
- **Every picture was a whole one.** For one typed letter Windows copied the 8.3 million pixels of a 4K screen, and usee averaged all of them down to the recording's size.
- **Pictures were made to be thrown away.** For a recording at 30 pictures a second, Windows was still asked for all 60 of the screen.
- **Without a hardware encoder the processor encodes.** At 1080p and 60 pictures a second that took one and a half of this laptop's two cores, which left little for the program being recorded.

## Decision

### Only what changed is drawn

Since Windows 11 24H2, Windows can draw no more of a picture than what changed, and says where that is (`IGraphicsCaptureSession4`, `IDirect3D11CaptureFrame2`). The host asks for this.

- Around the parts that changed, the texture holds whatever an earlier picture left there. Microsoft's documentation does not say so; it was measured. `StandingPicture` therefore keeps the whole picture that stands, and copies the parts into it. It does so in a texture of the host's own, made when the first part comes: Windows takes no notice of what is written into the textures of a capture, and reports no error either. For a 4K screen that is 33 MB.
- `PictureConverter` keeps the picture it made for the encoder, and draws only the places where the change shows, a few pixels wider, as far as its filters reach. The encoder gets a copy.
- The brightness, which was most of that work, is computed instead of drawn on a graphics card that allows it: a compute shader with the same formula as the pixel shader. Windows' software device draws faster than it computes, so there it is still drawn.
- Pictures are whole, as they always were, on an older Windows, of a display that is turned, and where Windows draws the pointer into the recording. Nobody has measured the last two in parts.
- After each segment the host asks for one whole picture. Were a part ever missed, it would not stay wrong for more than some ten seconds.

### Windows is asked only for pictures that are taken

The capture's shortest interval (`IGraphicsCaptureSession5`) is now three quarters of the recording's frame, the least that `PictureSchedule` leaves between two pictures, in place of 4 ms.

An older Windows knows no interval and gives them all. There the schedule passes over the ones between. It takes one of them after all only when no other was shown within a frame and a half after the last it took: a screen that keeps changing has always shown the next one by then, whatever its rate.

As a picture may hold only what changed, a host that is late can no longer skip to the newest. It takes over all that wait, one after the other, and records those the schedule wants, each for the moment it was shown.

### Nothing of usee's own moves while it records

The light is lit in one second and dim in the next. It changes together with the time beside it, so the computer has one picture a second to draw for both, in place of 60. The same goes for the light on Home and in the title bar.

### At most 30 pictures a second without a hardware encoder

Where the processor has to encode, a recording takes at most 30 pictures a second, whatever was chosen. The journal and the project name the rate that was recorded.

## Alternatives

- **Desktop Duplication**, Windows' older way to capture a screen, has always said what changed. It captures displays and no windows, so there would be two ways to capture, each with faults of its own.
- **Going down in size or rate while the computer is busy.** The segments of a recording have to be of one size (ADR-018), and the rate gives way as it is: a picture that comes too late is left out.
- **The encoder's faster settings** (`CODECAPI_AVEncCommonQualityVsSpeed`). None was faster than the default, on this laptop's encoder or on Windows' own.
- **Fewer textures for Windows to draw into**, to save memory. Pictures would go missing again (ADR-017).

## Consequences

Measured on the owner's laptop (Ryzen 3 3250U, Vega 3, one 3840 × 2160 display at 60 Hz) on mains power, with the host of usee 0.1.5 and with this one. A window of the test's own, of 3840 × 2040, is recorded for about ten seconds at 1080p and 60 pictures a second.

| What changes at every refresh | Host  | Graphics card's 3D engine: usee | Windows    |
| ----------------------------- | ----- | ------------------------------- | ---------- |
| 80 × 80 pixels                | 0.1.5 | 28 %                            | 19 %       |
|                               | this  | 5 %                             | 2 %        |
| All of it                     | 0.1.5 | 21 %                            | 17 %       |
|                               | this  | 16 to 17 %                      | 18 to 20 % |

The graphics card slows down when it has less to do, so these shares compare between the two hosts, not between a small change and a large one. None of these recordings lost a picture.

- With the small change the laptop's whole processor was busy to 58 % at 85 % of its base speed, and is to 49 % at 67 %. While everything changes the host takes what it took before, 34 to 40 % of one core.
- Drawing the brightness of a 4K picture at 1080p took 1.6 ms, and computing it takes 0.34 ms. At 1440p it was 3.0 ms and is 0.63 ms.
- The video engine of the graphics card, which encodes, is as busy as before while everything changes, at about 65 %.
- With Windows' software encoder a recording at 1080p takes 161 % of a core at 60 pictures a second and 80 % at 30. Of the whole laptop that is 72 to 82 % against 53 to 56 %.
- The window of that table lay behind others. For one that can partly be seen the shares were 24 and 18 % against 4 and 3 % (80 × 80 pixels, on battery). With nine tenths of it changing they were 20 and 17 % against 21 and 18 %: there the parts gain nothing, and putting them together costs next to nothing.
- What the host puts together is what a window shows. One of the test's own was drawn into, scrolled and resized at random and compared 62 times, and no pixel differed. `native/recorder-host/tests/capture_tests.cpp` compares it again for whoever asks for it (docs/testing.md). The first version wrote into Windows' textures and was wrong nearly every time, which no other test could see: theirs were textures one can write into. They no longer are.
- Windows' capture service can lock itself up over a window that closes while its capture is let go. On build 26300 that call once never came back. The host makes it on a thread of its own, so the recording ends all the same.
- `framesDropped` no longer counts what was shown during a pause.
- The same holds for the display itself, with everything else that was on it. It was compared with a whole capture 110 times, after a window had been drawn into and moved and a page had scrolled in Chromium, each time once these had rested for a tenth of a second. In most of them some pixels were off by 1 or 2 of 255, because Windows rounds a little differently when it draws only a part; no pixel was off by more. While a window is still being drawn into, even two whole captures of one moment differ, so that is no time to compare.
- Not measured yet: the graphics cards of Intel and NVIDIA. Where one of them cannot do what is asked, the host does without it, as it does on an older Windows.
- Projects and the protocol stay as they are.
