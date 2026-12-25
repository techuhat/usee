import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CANVAS_STYLE,
  canvasStyleProblem,
  outputAspect,
  pictureLayout,
  type CanvasStyle,
} from './canvas';

const WIDE = 16 / 9;
const style = (patch: Partial<CanvasStyle>): CanvasStyle => ({ ...DEFAULT_CANVAS_STYLE, ...patch });

describe('canvas style', () => {
  it('reads the output aspect from the preset, or keeps the source’s', () => {
    expect(outputAspect(style({ aspect: 'source' }), WIDE)).toBeCloseTo(WIDE, 6);
    expect(outputAspect(style({ aspect: '16:9' }), 1)).toBeCloseTo(WIDE, 6);
    expect(outputAspect(style({ aspect: '9:16' }), WIDE)).toBeCloseTo(9 / 16, 6);
    expect(outputAspect(style({ aspect: '1:1' }), WIDE)).toBe(1);
    expect(outputAspect(style({ aspect: '4:5' }), WIDE)).toBeCloseTo(0.8, 6);
  });

  it('fills the output when the picture keeps the source’s shape, no padding', () => {
    const layout = pictureLayout(DEFAULT_CANVAS_STYLE, WIDE);
    expect(layout).toMatchObject({ x: 0, y: 0, width: 1, height: 1, radius: 0 });
  });

  it('letterboxes a wide picture on a square output, centred', () => {
    const layout = pictureLayout(style({ aspect: '1:1' }), WIDE);
    expect(layout.width).toBeCloseTo(1, 6);
    expect(layout.height).toBeCloseTo(9 / 16, 6);
    expect(layout.y).toBeCloseTo((1 - 9 / 16) / 2, 6);
    expect(layout.x).toBeCloseTo(0, 6);
  });

  it('insets by the padding, fitting and centring the picture in the padded box', () => {
    // A wide picture on a tall output is limited by width, so its inset in x is the padding.
    const tall = pictureLayout(style({ aspect: '9:16', padding: 0.1 }), WIDE);
    expect(tall.x).toBeCloseTo(0.1, 6);
    expect(tall.width).toBeCloseTo(0.8, 6);
    expect(tall.y).toBeCloseTo((1 - tall.height) / 2, 6);
    // With no padding the same picture reaches the output's edges.
    expect(pictureLayout(style({ aspect: '9:16' }), WIDE).x).toBeCloseTo(0, 6);
  });

  it('fits a picture whole into an output that another recording gave its shape', () => {
    // A window of 960 × 600 after a display of 1280 × 720: bands at its sides, none above.
    const after = pictureLayout(style({ aspect: 'source' }), 960 / 600, WIDE);
    expect(after.height).toBeCloseTo(1, 6);
    expect(after.width).toBeCloseTo(1.6 / WIDE, 6);
    expect(after.x).toBeCloseTo((1 - after.width) / 2, 6);
    // The padding stays the same share of the output's smaller side.
    expect(pictureLayout(style({ padding: 0.1 }), 960 / 600, WIDE).y).toBeCloseTo(0.1, 6);
  });

  it('scales the corner radius with the picture’s smaller side', () => {
    const square = pictureLayout(style({ aspect: '1:1', cornerRadius: 0.2 }), 1);
    // On a square output a square picture fills it; its smaller side is the full width.
    expect(square.radius).toBeCloseTo(0.2, 6);
    const none = pictureLayout(style({ cornerRadius: 0 }), WIDE);
    expect(none.radius).toBe(0);
  });

  it('accepts a bounded blurred recording backdrop', () => {
    expect(
      canvasStyleProblem(style({ background: { kind: 'blurred-source', blur: 0.04 } })),
    ).toBeUndefined();
    expect(canvasStyleProblem(style({ background: { kind: 'blurred-source', blur: 0.151 } }))).toBe(
      'backdrop blur must be 0.01-0.15',
    );
  });

  it('accepts an image backdrop, sharp or with a bounded blur', () => {
    const image = { kind: 'image', assetId: 'image-1' } as const;
    expect(canvasStyleProblem(style({ background: image }))).toBeUndefined();
    expect(canvasStyleProblem(style({ background: { ...image, blur: 0 } }))).toBeUndefined();
    expect(canvasStyleProblem(style({ background: { ...image, blur: 0.15 } }))).toBeUndefined();
    for (const blur of [-0.01, 0.151, Number.NaN]) {
      expect(canvasStyleProblem(style({ background: { ...image, blur } }))).toBe(
        'image blur must be 0-0.15',
      );
    }
  });
});
