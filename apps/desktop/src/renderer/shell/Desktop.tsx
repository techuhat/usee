import type { CaptureSource } from '@usee/contracts';

/**
 * A desktop drawn in the greys of a lit studio, 1280 × 720, for the pictures
 * that show what usee does (home/LookPreview.tsx, welcome/scenes.tsx). Its
 * colours are in styles/scenes.css, the same by day and by night: a picture
 * does not change with the theme.
 */

/** The arrow cursor, its tip at the origin. */
export const POINTER = 'M0 0v15.5l4.2-3.9 2.6 6 2.9-1.3-2.6-5.9h5.6z';

/** Where the pointer clicks in the drawing: the page's button. */
export const CLICK = { x: 300, y: 440 } as const;

/** What of the drawing each kind of source shows. */
export const VIEW_BOX: Readonly<Record<CaptureSource['kind'], string>> = {
  display: '0 0 1280 720',
  window: '120 72 800 500',
  region: '0 0 1280 720',
};

/** An app's window with a page in it; its picture is usee's own lens. */
export function PageWindow() {
  return (
    <g>
      <rect className="win" x="120" y="72" width="800" height="500" rx="18" />
      <path className="win-bar" d="M120 128V90a18 18 0 0 1 18-18h764a18 18 0 0 1 18 18v38z" />
      <rect className="win" x="148" y="90" width="300" height="20" rx="10" />
      <path className="win-buttons" d="M806 100h13M842 94h12v12h-12zM878 94l12 12M890 94l-12 12" />
      <g className="win-ink">
        <rect x="176" y="190" width="300" height="30" rx="9" />
        <rect x="176" y="234" width="220" height="30" rx="9" />
        <rect x="176" y="400" width="168" height="56" rx="28" />
      </g>
      <g className="win-text">
        <rect x="176" y="296" width="280" height="12" rx="6" />
        <rect x="176" y="320" width="310" height="12" rx="6" />
        <rect x="176" y="344" width="236" height="12" rx="6" />
      </g>
      <rect className="win" x="212" y="422" width="96" height="12" rx="6" />
      <rect className="win-picture" x="560" y="176" width="312" height="340" rx="22" />
      <circle className="win-lens" cx="716" cy="346" r="92" />
      <circle className="win-light" cx="716" cy="346" r="30" />
    </g>
  );
}

/** The whole desktop: the page's window, a terminal over it and the taskbar. */
export function Desktop() {
  return (
    <g>
      <rect className="desk" width="1280" height="720" />
      <circle className="desk-lens" cx="1040" cy="236" r="300" />
      <PageWindow />
      <rect className="term" x="840" y="330" width="340" height="268" rx="18" />
      <path className="term-bar" d="M840 374v-26a18 18 0 0 1 18-18h304a18 18 0 0 1 18 18v26z" />
      <g className="term-text">
        <rect x="868" y="404" width="150" height="11" rx="5.5" />
        <rect x="890" y="430" width="210" height="11" rx="5.5" />
        <rect x="890" y="456" width="120" height="11" rx="5.5" />
        <rect x="868" y="482" width="180" height="11" rx="5.5" />
        <rect x="890" y="508" width="236" height="11" rx="5.5" />
        <rect x="868" y="534" width="96" height="11" rx="5.5" />
      </g>
      <rect className="dock" x="450" y="640" width="380" height="58" rx="20" />
      <rect className="win-ink" x="474" y="654" width="30" height="30" rx="8" />
      <g className="dock-app">
        <rect x="522" y="654" width="30" height="30" rx="8" />
        <rect x="570" y="654" width="30" height="30" rx="8" />
        <rect x="618" y="654" width="30" height="30" rx="8" />
        <rect x="666" y="654" width="30" height="30" rx="8" />
        <rect x="728" y="663" width="78" height="12" rx="6" />
      </g>
    </g>
  );
}
