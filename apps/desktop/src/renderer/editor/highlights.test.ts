import { describe, expect, it } from 'vitest';

import type { CursorHighlightDto, CursorSettingsDto } from '@usee/contracts';

import { highlightChoiceOf, withHighlight } from './highlights';

const plain: CursorSettingsDto = {
  visible: true,
  size: 1.5,
  smoothing: 0.5,
  clickEffect: 'ripple',
};
const pink: CursorHighlightDto = { shape: 'circle', color: '#ff8fc7', size: 2 };

describe('the choice of a cursor highlight', () => {
  it('reads as none until there is one', () => {
    expect(highlightChoiceOf(plain)).toBe('none');
    expect(highlightChoiceOf({ ...plain, highlight: pink })).toBe('circle');
  });

  it('starts as a yellow mark of its usual size', () => {
    expect(withHighlight(plain, 'line')).toEqual({
      ...plain,
      highlight: { shape: 'line', color: '#ffe14d', size: 1 },
    });
  });

  it('keeps its ink and size in another shape', () => {
    expect(withHighlight({ ...plain, highlight: pink }, 'line')).toEqual({
      ...plain,
      highlight: { ...pink, shape: 'line' },
    });
  });

  it('leaves nothing behind when it goes', () => {
    expect(withHighlight({ ...plain, highlight: pink }, 'none')).toStrictEqual(plain);
  });
});
