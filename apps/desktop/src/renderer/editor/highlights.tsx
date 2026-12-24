import type { CursorHighlightDto } from '@usee/contracts';

import { Swatches, type Choice, type Swatch } from './ui';

/** What marks the cursor, as one choice. */
export type HighlightChoice = CursorHighlightDto['shape'] | 'none';

export const HIGHLIGHTS: readonly Choice<HighlightChoice>[] = [
  { value: 'none', label: 'None' },
  { value: 'circle', label: 'Circle' },
  { value: 'line', label: 'Reading line' },
];

const YELLOW = '#ffe14d';

/** A highlighter pen's inks, pale enough to read words through. */
const INKS: readonly Swatch[] = [
  { id: YELLOW, name: 'Yellow', paint: YELLOW },
  { id: '#7ee36b', name: 'Green', paint: '#7ee36b' },
  { id: '#ff8fc7', name: 'Pink', paint: '#ff8fc7' },
  { id: '#ffab40', name: 'Orange', paint: '#ffab40' },
  { id: '#7cc8ff', name: 'Blue', paint: '#7cc8ff' },
];

/** The settings that hold a highlight: a project's cursor's, and new recordings'. */
interface Highlighted {
  readonly highlight?: CursorHighlightDto;
}

export function highlightChoiceOf({ highlight }: Highlighted): HighlightChoice {
  return highlight?.shape ?? 'none';
}

/** The settings with another highlight, in the ink and size of the one they had. */
export function withHighlight<Settings extends Highlighted>(
  { highlight, ...rest }: Settings,
  choice: HighlightChoice,
) {
  return choice === 'none'
    ? rest
    : { ...rest, highlight: { color: YELLOW, size: 1, ...highlight, shape: choice } };
}

/** The ink of a highlight, one click each. */
export function HighlightInks({
  highlight,
  disabled = false,
  onChange,
}: {
  readonly highlight: CursorHighlightDto;
  readonly disabled?: boolean;
  readonly onChange: (highlight: CursorHighlightDto) => void;
}) {
  return (
    <Swatches
      label="Highlight colour"
      swatches={INKS}
      selected={INKS.find((ink) => ink.id === highlight.color.toLowerCase())?.id}
      disabled={disabled}
      onPick={(ink) => onChange({ ...highlight, color: ink.id })}
    />
  );
}
