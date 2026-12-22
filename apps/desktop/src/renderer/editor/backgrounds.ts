import type { CanvasStyleDto } from '@usee/contracts';

import type { Swatch } from './ui';

export type Background = CanvasStyleDto['background'];
export type BackgroundSwatch = Swatch & { readonly background: Background };

/**
 * What can go behind a recording: its own picture blurred, then plain papers,
 * the way a photo studio hangs one behind its subject. A plain colour can take
 * a second one in the canvas panel; no preset starts as a gradient.
 */
export const BACKGROUNDS: readonly BackgroundSwatch[] = [
  {
    id: 'soft',
    name: 'Soft blur',
    paint: 'radial-gradient(circle at 34% 34%, #a6a6a6, #555555 78%)',
    background: { kind: 'blurred-source', blur: 0.04 },
  },
  paper('chalk', 'Chalk', '#ececea'),
  paper('sand', 'Sand', '#d8c7a9'),
  paper('saffron', 'Saffron', '#d99a2b'),
  paper('coral', 'Coral', '#d9694f'),
  paper('brick', 'Brick', '#8c3b2e'),
  paper('plum', 'Plum', '#5a2f43'),
  paper('moss', 'Moss', '#7c8450'),
  paper('pine', 'Pine', '#23493b'),
  paper('stone', 'Stone', '#8b8b87'),
  paper('graphite', 'Graphite', '#3a3a39'),
  paper('black', 'Black', '#101010'),
];

function paper(id: string, name: string, color: string): BackgroundSwatch {
  return { id, name, paint: color, background: { kind: 'solid', color } };
}

/** An image is the same background whatever its blur, which has a slider of its own. */
export function sameBackground(a: Background, b: Background): boolean {
  return a.kind === 'image' && b.kind === 'image'
    ? a.assetId === b.assetId
    : JSON.stringify(a) === JSON.stringify(b);
}

/** `color` (#rrggbb) a third darker: what a plain colour runs to when it first takes a second one. */
export function darker(color: string): string {
  const channels = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  return `#${channels
    .map((channel) =>
      Math.round(channel * 0.65)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
