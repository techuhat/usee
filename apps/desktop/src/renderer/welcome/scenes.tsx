import { useStore } from 'zustand';

import { BACKGROUNDS } from '../editor/backgrounds';
import { LookPreview } from '../home/LookPreview';
import type { SettingsStore } from '../settings/settings-store';
import { CLICK, Desktop, POINTER, VIEW_BOX } from '../shell/Desktop';

/**
 * The welcome tour's pictures (Welcome.tsx), drawn on the same desktop as
 * Home's and moved by styles/welcome.css on a loop; with less motion asked for,
 * each holds its key frame.
 */

/** The paper a preset hangs behind a recording, as a paint. */
function paper(id: string): string | undefined {
  return BACKGROUNDS.find((background) => background.id === id)?.paint;
}

/** What usee makes of a recording: a click, and the camera moving in on it and back out. */
export function AutoZoomScene() {
  return (
    <div className="look-preview" style={{ background: paper('coral') }} aria-hidden="true">
      <svg className="look-picture framed" viewBox={VIEW_BOX.display} focusable="false">
        <g className="tour-camera">
          <Desktop />
          <g transform={`translate(${CLICK.x} ${CLICK.y})`}>
            <circle className="click-ring tour-click" r="30" />
            <g className="tour-pointer">
              <path className="pointer" d={POINTER} transform="scale(2.5)" />
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}

/** An area drawn over the desktop, the countdown, then the bar that controls the recording. */
export function AreaScene() {
  return (
    <svg className="scene" viewBox={VIEW_BOX.display} aria-hidden="true" focusable="false">
      <Desktop />
      <path
        className="area-dim tour-dim"
        fillRule="evenodd"
        d="M0 0h1280v720H0zM360 130v360h640V130z"
      />
      <rect className="area-edge tour-area" x="360" y="130" width="640" height="360" />
      <g className="tour-count">
        <circle cx="680" cy="310" r="76" />
        {['3', '2', '1'].map((number) => (
          <text key={number} className={`count-${number}`} x="680" y="341">
            {number}
          </text>
        ))}
      </g>
      <g className="tour-bar">
        <g transform="translate(454 548) scale(1.4)">
          <rect className="bar-plate" width="266" height="52" rx="10" />
          <circle className="bar-live" cx="22" cy="26" r="5" />
          <text x="36" y="31">
            0:01
          </text>
          <circle className="bar-control" cx="126" cy="26" r="17" />
          <path className="bar-ink" d="M121 20h3v12h-3zM128 20h3v12h-3z" />
          <circle className="bar-control" cx="166" cy="26" r="17" />
          <circle className="bar-lens" cx="166" cy="26" r="5" />
          <rect className="bar-ink" x="190" y="9" width="68" height="34" rx="17" />
          <rect className="bar-stop-sign" x="203" y="21.5" width="9" height="9" rx="2" />
          <text className="bar-word" x="218" y="30.5">
            Stop
          </text>
        </g>
      </g>
    </svg>
  );
}

/** The recordings in the folder below: what each stands on, newest first. */
const FOLDER = ['coral', 'moss', 'sand', 'plum', 'saffron', 'pine'] as const;

/** A new recording landing in its folder on this computer, beside the ones before it. */
export function FolderScene() {
  return (
    <svg className="scene" viewBox="0 0 1280 720" aria-hidden="true" focusable="false">
      <rect className="desk" width="1280" height="720" />
      <circle className="desk-lens" cx="1040" cy="236" r="300" />
      <rect className="win" x="170" y="92" width="940" height="536" rx="18" />
      <path className="win-bar" d="M170 152v-42a18 18 0 0 1 18-18h904a18 18 0 0 1 18 18v42z" />
      <rect className="win" x="198" y="106" width="420" height="32" rx="16" />
      <path
        className="folder-sign"
        d="M216 117a2 2 0 0 1 2-2h5l2.5 3H234a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-16a2 2 0 0 1-2-2z"
      />
      <text className="folder-path" x="248" y="128">
        Videos
      </text>
      <path className="folder-step" d="m318 117 5 5-5 5" />
      <text className="folder-path" x="336" y="128">
        usee
      </text>
      <path
        className="win-buttons"
        d="M996 122h13M1032 116h12v12h-12zM1068 116l12 12M1080 116l-12 12"
      />
      <path className="folder-side" d="M170 152h190v476H188a18 18 0 0 1-18-18z" />
      <rect className="folder-here" x="186" y="256" width="158" height="36" rx="12" />
      <g className="win-text">
        <rect x="204" y="184" width="96" height="11" rx="5.5" />
        <rect x="204" y="226" width="116" height="11" rx="5.5" />
        <rect x="204" y="310" width="82" height="11" rx="5.5" />
        <rect x="204" y="352" width="104" height="11" rx="5.5" />
      </g>
      <rect className="win-ink" x="204" y="268" width="88" height="12" rx="6" />
      {FOLDER.map((id, at) => (
        <g
          key={id}
          transform={`translate(${396 + (at % 3) * 232} ${188 + Math.floor(at / 3) * 214})`}
        >
          <g className={at === 0 ? 'folder-new' : undefined}>
            <rect width="206" height="116" rx="16" fill={paper(id)} />
            <rect className="win" x="32" y="18" width="142" height="80" rx="7" />
            <path className="win-bar" d="M32 34v-9a7 7 0 0 1 7-7h128a7 7 0 0 1 7 7v9z" />
            <rect className="win-ink" x="46" y="50" width="62" height="9" rx="4.5" />
            <rect className="win-text" x="46" y="68" width="84" height="7" rx="3.5" />
            <rect className="win-ink" x="4" y="134" width="138" height="11" rx="5.5" />
            <rect className="win-text" x="4" y="156" width="92" height="9" rx="4.5" />
          </g>
        </g>
      ))}
    </svg>
  );
}

/** The looks chosen on the last step, as Home shows them. */
export function LooksScene({ settings }: { readonly settings: SettingsStore }) {
  const looks = useStore(settings, (state) => state.settings?.newProjects);
  return looks === undefined ? null : <LookPreview looks={looks} />;
}
