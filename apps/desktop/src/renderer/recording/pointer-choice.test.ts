import { describe, expect, it } from 'vitest';

import { POINTER_CHOICES, pointerChoiceOf, pointerSettings } from './pointer-choice';

describe('the pointer choice', () => {
  it('comes back from the settings it makes', () => {
    for (const { value } of POINTER_CHOICES) {
      expect(pointerChoiceOf(pointerSettings(value))).toBe(value);
    }
  });

  it('reads settings saved as two switches', () => {
    expect(pointerChoiceOf({ trackPointer: true, includeCursor: false })).toBe('smooth');
    expect(pointerChoiceOf({ trackPointer: false, includeCursor: true })).toBe('plain');
    expect(pointerChoiceOf({ trackPointer: false, includeCursor: false })).toBe('hidden');
  });
});
