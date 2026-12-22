import { describe, expect, it } from 'vitest';

import { DEFAULT_CANVAS_STYLE } from '@usee/domain';

import { BACKGROUNDS, darker } from '../editor/backgrounds';
import { canvasForLook, LOOK_SWATCHES, lookOf } from './looks';

describe('the looks new recordings start with', () => {
  it('finds each swatch again from the canvas it makes', () => {
    for (const { id } of LOOK_SWATCHES) {
      expect(lookOf(canvasForLook(id))).toBe(id);
    }
  });

  it('leaves the picture edge to edge without a background, and frames it on one', () => {
    expect(canvasForLook('none')).toEqual(DEFAULT_CANVAS_STYLE);
    expect(canvasForLook('moss')).toMatchObject({
      padding: 0.08,
      cornerRadius: 0.03,
      background: { kind: 'solid', color: '#7c8450' },
    });
  });

  it('names no swatch for a background that is not one, such as an earlier gradient', () => {
    const canvas = {
      ...canvasForLook('moss'),
      background: { kind: 'gradient', from: '#1b2550', to: '#6d3bd1', angle: 135 },
    } as const;
    expect(lookOf(canvas)).toBeUndefined();
  });

  it('starts no preset as a gradient, and shades a plain colour into a darker one', () => {
    expect(BACKGROUNDS.map(({ background }) => background.kind)).not.toContain('gradient');
    expect(darker('#d9694f')).toBe('#8d4433');
    expect(darker('#000000')).toBe('#000000');
  });
});
