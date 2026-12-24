import { useState } from 'react';

import type {
  CanvasStyleDto,
  CaptureSource,
  CursorHighlightDto,
  NewProjectDefaults,
} from '@usee/contracts';

import type { PointerChoice } from '../recording/pointer-choice';
import { CLICK, Desktop, PageWindow, POINTER, VIEW_BOX } from '../shell/Desktop';
import { MOTION } from '../shell/motion';

/** The canvas behind the picture as CSS paint; undefined for one the picture itself makes. */
function paintOf({ padding, background }: CanvasStyleDto): string | undefined {
  if (padding === 0) {
    return undefined;
  }
  switch (background.kind) {
    case 'solid':
      return background.color;
    case 'gradient':
      return `linear-gradient(${background.angle}deg, ${background.from}, ${background.to})`;
    case 'blurred-source':
    case 'image':
      return undefined;
  }
}

/** True from the moment `on` is switched on until `end` is called: a look plays once, then rests. */
function useJustSwitchedOn(on: boolean): readonly [boolean, () => void] {
  const [playing, setPlaying] = useState(false);
  const [before, setBefore] = useState(on);
  if (on !== before) {
    setBefore(on);
    setPlaying(on && MOTION);
  }
  return [playing, () => setPlaying(false)];
}

/** The area's outline in the drawing, in the shape of the one chosen on the screen. */
function areaOf(shape: number): { x: number; y: number; width: number; height: number } {
  const width = Math.min(640, 350 * shape);
  const height = width / shape;
  return { x: 470 - width / 2, y: 330 - height / 2, width, height };
}

/** How high the box around the drawn pointer is; a highlight is measured by it. */
const POINTER_BOX = 53;

/** The highlight at the drawn pointer, as the editor draws it (editor/compositor.ts). */
function Highlight({ shape, color, size }: CursorHighlightDto) {
  const box = POINTER_BOX * size;
  const mark =
    shape === 'circle' ? (
      <circle r={box * 1.1} />
    ) : (
      <rect x={-CLICK.x - 4} y={-box / 2} width="1288" height={box} />
    );
  return (
    <>
      <g className="mark-ink" fill={color}>
        {mark}
      </g>
      <g className="mark-edge" stroke={color}>
        {mark}
      </g>
    </>
  );
}

/**
 * What a new recording will look like: a drawn desktop, window or area on the
 * chosen background. Switching the zoom or the 3D motion on plays it once.
 */
export function LookPreview({
  looks,
  source = 'display',
  pointer = 'smooth',
  areaShape = 16 / 9,
}: {
  readonly looks: NewProjectDefaults;
  readonly source?: CaptureSource['kind'];
  readonly pointer?: PointerChoice;
  /** The chosen area's width over its height. */
  readonly areaShape?: number;
}) {
  const { canvas } = looks;
  const framed = canvas.padding > 0;
  const [zooming, endZoom] = useJustSwitchedOn(looks.autoZoom);
  const [turning, endTurn] = useJustSwitchedOn(looks.autoZoom && looks.turn3d > 0);
  const scene = source === 'window' ? <PageWindow /> : <Desktop />;
  const area = areaOf(areaShape);
  return (
    <div className="look-preview" style={{ background: paintOf(canvas) }} aria-hidden="true">
      {framed && canvas.background.kind === 'blurred-source' && (
        <svg className="look-backdrop" viewBox={VIEW_BOX[source]} focusable="false">
          {scene}
        </svg>
      )}
      <svg
        className={`look-picture${framed ? ' framed' : ''}${turning ? ' turning' : ''}`}
        viewBox={VIEW_BOX[source]}
        focusable="false"
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) {
            endTurn();
          } else {
            endZoom();
          }
        }}
      >
        <g className={zooming ? 'look-camera zooming' : 'look-camera'}>
          {scene}
          {source === 'region' && (
            <>
              <path
                className="area-dim"
                fillRule="evenodd"
                d={`M0 0h1280v720H0zM${area.x} ${area.y}v${area.height}h${area.width}v${-area.height}z`}
              />
              <rect className="area-edge" {...area} />
            </>
          )}
          {pointer !== 'hidden' && (
            <g transform={`translate(${CLICK.x} ${CLICK.y})`}>
              {pointer === 'smooth' && (
                <>
                  {looks.highlight !== undefined && <Highlight {...looks.highlight} />}
                  <circle className="click-ring" r="30" />
                </>
              )}
              <path className="pointer" d={POINTER} transform="scale(2.5)" />
            </g>
          )}
        </g>
      </svg>
    </div>
  );
}
