/**
 * The colour behind every page, by theme. Main paints a window with it before
 * its page loads, and Windows draws the caption buttons on it; the pages' own
 * `--ground` is the same (apps/desktop/src/renderer/styles/tokens.css).
 */
export const WINDOW_GROUND = { light: '#f5f5f5', dark: '#171717' } as const;

/** The title bar the app draws, in DIPs: the caption buttons over it are as tall. */
export const TITLE_BAR_HEIGHT = 48;
