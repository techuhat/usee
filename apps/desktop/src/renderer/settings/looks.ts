import type { CanvasStyleDto } from '@usee/contracts';
import { DEFAULT_CANVAS_STYLE } from '@usee/domain';

import { BACKGROUNDS, sameBackground } from '../editor/backgrounds';
import type { Swatch } from '../editor/ui';

/** No background: the recording fills the frame edge to edge. Its swatch is crossed out. */
export const NO_BACKGROUND: Swatch = {
  id: 'none',
  name: 'None',
  paint:
    'linear-gradient(135deg, transparent 47%, var(--ink-2) 47% 53%, transparent 53%), var(--control)',
};

/** The backgrounds a new recording can start on: none, then everything the editor offers. */
export const LOOK_SWATCHES: readonly Swatch[] = [NO_BACKGROUND, ...BACKGROUNDS];

/** A framed picture: some room around it, rounded corners and a soft shadow. */
const FRAMED = {
  padding: 0.08,
  cornerRadius: 0.03,
  shadow: { opacity: 0.45, blur: 0.04, offsetY: 0.01 },
} as const;

/** The canvas a new recording starts with on the swatch `id`. */
export function canvasForLook(id: string): CanvasStyleDto {
  const swatch = BACKGROUNDS.find((candidate) => candidate.id === id);
  return swatch === undefined
    ? DEFAULT_CANVAS_STYLE
    : { ...DEFAULT_CANVAS_STYLE, ...FRAMED, background: swatch.background };
}

/** The swatch a canvas was made from; undefined for a background no swatch has. */
export function lookOf(canvas: CanvasStyleDto): string | undefined {
  return canvas.padding === 0
    ? NO_BACKGROUND.id
    : BACKGROUNDS.find((swatch) => sameBackground(swatch.background, canvas.background))?.id;
}
