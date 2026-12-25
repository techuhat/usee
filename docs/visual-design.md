# Visual design

What usee looks like and why. The values themselves live in `apps/desktop/src/renderer/styles/tokens.css`; this page says what each one is for, so that a new screen looks like the others.

The look dates from 2026-12-22. The owner asked for one that is usee's own and professional, without the gradients and the blue that generated interfaces share.

## The idea: a photo studio

usee shows other people's pictures. A room for judging pictures is grey, so that nothing beside them tints them, and a photo studio hangs a plain sheet of paper behind its subject. So the interface is grey without a hue, and colour comes from two places: the recording, and the paper behind it.

## Rules

1. **Greys have no hue.** Red, green and blue are equal in every surface and every word.
2. **Ink does the work.** What is on, chosen or the next step is filled with ink: near-black in the light theme, near-white in the dark one. A view has one filled button (`primary`); the others are grey or plain words (`ghost`).
3. **Amber is the tally light** (`--tally`). It marks what is selected in the picture and on the timeline, and it is the light in usee's mark. It is not a decoration and not a button's colour.
4. **Red records** (`--record`, `--live`). Start, the live dot and Stop's square use it, and nothing else does. A problem has a red of its own (`--error`), always with words.
5. **No gradients, glows or glass** in the app's own surfaces. A surface stands out by one step of grey, and what floats has one soft shadow (`--float`). A gradient exists only where someone picks one for their own canvas.
6. **The shell follows Windows' theme; the editor is dark.** Home, Recordings, Settings and the welcome tour are light or dark as Windows is. The editor, the recording bar and the area picker are always dark, as a picture is judged best in a dark surround and the bar must look the same over any app.
7. **One typeface, Onest**, bundled with the app under the Open Font License. Size and weight make the order; there are no capitals-only labels. Times and measures use `tabular-nums`, so they do not shake as they change.
8. **Corners follow size.** What holds more is rounder (`--round-panel` down to `--round-inner`), and an inner corner fits inside the one around it.
9. **Motion answers something.** A colour changes in `--quick`, a thing takes its place in `--settle`. The intro and the welcome tour's pictures are the only motion that starts on its own, and none of it plays when Windows asks for less motion. While usee records, nothing of its own moves: the live light is lit in one second and dim in the next, as the time beside it counts on (ADR-020).
10. **Words read at 4.5:1 or better** in both themes and are never smaller than 12 px. A control is at least 24 px to hit. Whatever a colour says, a word, a shape or a name for screen readers says too, and every control works from the keyboard and in Windows' contrast themes.

## Papers

`editor/backgrounds.ts` lists what can go behind a recording: its own picture, blurred, and eleven plain papers from Chalk to Black. No preset starts as a gradient. A plain colour can take a second one, which starts a third darker than the first, so it falls off as a lit paper does. A new project starts on Black (`#101010`), which shows only once the picture has room around it. A project made before v0.1.4 keeps the background it had.

What people draw on a recording has its own palette, `MARK_COLOURS` in `editor/controls.tsx`: six colours that stay visible over any picture, the same for the cursor and for annotations. The cursor's highlight has five of its own (`editor/highlights.tsx`), a highlighter pen's, pale enough to read words through.

## Where things are

| File (in `styles/`)                                                                     | Holds                                                                       |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `tokens.css`                                                                            | Colours, type, corners, shadows and timing, each named for its role         |
| `base.css`                                                                              | Elements as they are without a class: headings, focus ring, scrollbars      |
| `controls.css`                                                                          | Buttons, lists, switches, sliders, swatches, rows, keys                     |
| `scenes.css`                                                                            | The drawn desktop that shows what usee does (`shell/Desktop.tsx`)           |
| `shell.css`                                                                             | The window's frame, its title bar and the intro                             |
| `home`, `library`, `settings`, `editor`, `timeline`, `overlays`, `recording`, `welcome` | One screen or part each                                                     |
| `contrast.css`                                                                          | What Windows' contrast themes need, since they drop backgrounds and shadows |

The shared controls are components in `editor/ui.tsx` and `editor/controls.tsx`. A screen uses those and names roles; it does not restyle a button or write a colour. Raw colours outside `tokens.css` belong only to drawings and to what lies over a recording, which must look the same in either theme.

Two things to know before changing a colour:

- Each themed token is a `light-dark()` pair, resolved by the `color-scheme` of the element that uses it. A part that is always dark sets `color-scheme: dark` and names its own `background` and `color` again, since inherited ones were resolved further up.
- `vite.config.ts` sets `cssTarget: false`. With a target, Vite's CSS minifier rewrites `light-dark()` for older browsers in a way that ignores such a part.

## The window

The app draws its own title bar, 48 px high, and Windows draws its caption buttons over the right end of it (`main/main-window.ts`). The page names the bar's colour in `<meta name="theme-color">`, and main repaints the caption buttons when it changes. `WINDOW_GROUND` and `TITLE_BAR_HEIGHT` in `@usee/contracts` are the two values both sides share. No control may lie under the caption buttons, which test pictures do not show.

## The icon

`scripts/build-icon.mjs` draws the icon in code for every size Windows asks for: the light theme's mark, an ink plate with a white lens ring and the tally light, in flat colours. A thin grey edge keeps the plate visible on a dark taskbar. The Store's key art is the icon on Coral paper.

## The website

`site/` is plain HTML, one style sheet and one script, made of the app's own parts: the greys, the eleven papers, Onest and the mark. Where the app lays one sheet of paper behind the recording, the home page stands on it. Its first screen and "git to it" take the paper the visitor picks, Pine at first, and the canvas in the editor's picture is see-through, so the paper shows there too. The site shares no code with the app, so `styles.css` writes the papers out: a paper that changes in the app changes there as well.

The recording beside "The camera follows you" and the two screens among the features are pages drawn in HTML, not pictures of pages, so the camera can go as near as it likes. It has the lens and the angles of the app's own camera moves, which `styles.css` writes out as it does the papers. With the script it also goes where the recording is clicked and follows the pointer until that rests; without it, the choices under the words still move it.

Every page works without the script, holds still for whoever asks Windows for less motion, and loads nothing from another server, which its Content-Security-Policy enforces.

## What the tests keep

- `tests/integration/design-tokens.test.ts` reads `tokens.css` and checks the contrast of every pair of words and surface in both themes, that greys have no hue, and that the ground and the title bar's height match what main uses.
- `tests/e2e/caption-buttons.ts` checks, in the shell, the tour and the editor, that no control lies under the caption buttons.
- The preview goldens (docs/testing.md) keep the drawing of the recording itself.
