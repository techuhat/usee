import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { TITLE_BAR_HEIGHT, WINDOW_GROUND } from '@usee/contracts';
import { describe, expect, it } from 'vitest';

/** The interface's colours, read from its style sheet (docs/visual-design.md). */
const sheet = readFileSync(
  fileURLToPath(new URL('../../apps/desktop/src/renderer/styles/tokens.css', import.meta.url)),
  'utf8',
);

type Theme = 'light' | 'dark';

/** A token's value in one theme: the half of `light-dark()` it names, or the value for both. */
function token(name: string, theme: Theme): string {
  const value = new RegExp(`^\\s*--${name}: ([^;]+);`, 'm').exec(sheet)?.[1];
  if (value === undefined) {
    throw new Error(`tokens.css has no --${name}.`);
  }
  const themed = /^light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)$/.exec(value);
  return (theme === 'light' ? themed?.[1] : themed?.[2]) ?? value;
}

function channels(color: string): readonly [number, number, number] {
  expect(color).toMatch(/^#[0-9a-f]{6}$/);
  const at = (from: number) => Number.parseInt(color.slice(from, from + 2), 16);
  return [at(1), at(3), at(5)];
}

/** WCAG 2.2's contrast ratio of two colours. */
function contrast(first: string, second: string): number {
  const luminance = (color: string) => {
    const [red, green, blue] = channels(color).map((channel) => {
      const part = channel / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (lighter + 0.05) / (darker + 0.05);
}

const SURFACES = ['ground', 'surface', 'control', 'control-hover'] as const;

/** Words, and everything they are read on. */
const WORDS: readonly (readonly [string, readonly string[]])[] = [
  ['ink', [...SURFACES, 'stage', 'thumb']],
  ['ink-2', SURFACES],
  ['on-ink', ['ink']],
  ['on-record', ['record', 'record-hover']],
  ['on-tally', ['tally']],
  ['live', ['ground', 'surface']],
  ['error', ['ground', 'surface', 'control', 'error-wash']],
  ['on-bar-zoom', ['bar-zoom']],
  ['on-bar-blur', ['bar-blur']],
  ['on-bar-note', ['bar-note']],
];

describe.each<Theme>(['light', 'dark'])('the %s theme', (theme) => {
  it.each(WORDS.flatMap(([words, on]) => on.map((under) => [words, under] as const)))(
    'keeps --%s readable on --%s',
    (words, under) => {
      expect(contrast(token(words, theme), token(under, theme))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('has greys without a hue, so nothing beside a picture tints it', () => {
    for (const name of [...SURFACES, 'stage', 'thumb', 'ink', 'ink-2', 'on-ink']) {
      const [red, green, blue] = channels(token(name, theme));
      expect([name, green, blue]).toEqual([name, red, red]);
    }
  });

  it('has the ground main paints a window with before its page loads', () => {
    expect(token('ground', theme)).toBe(WINDOW_GROUND[theme]);
  });
});

it('shows the edge of what is selected on the editor’s darkest and lightest greys', () => {
  for (const under of ['stage', 'ground', 'control-hover']) {
    expect(contrast(token('tally', 'dark'), token(under, 'dark'))).toBeGreaterThanOrEqual(3);
  }
});

it('has a title bar as tall as the caption buttons Windows draws on it', () => {
  expect(token('title-bar', 'light')).toBe(`${TITLE_BAR_HEIGHT / 16}rem`);
});
