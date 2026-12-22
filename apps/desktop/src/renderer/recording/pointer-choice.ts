import type { RecordingDefaults } from '@usee/contracts';

import type { Option } from '../editor/ui';

/**
 * How a recording shows the pointer, as one choice. Behind it are two settings,
 * of which `includeCursor` counts only while the pointer is not recorded.
 */
export type PointerChoice = 'smooth' | 'plain' | 'hidden';

export const POINTER_CHOICES: readonly Option<PointerChoice>[] = [
  { value: 'smooth', label: 'Smooth, with effects' },
  { value: 'plain', label: 'As it is' },
  { value: 'hidden', label: 'Hidden' },
];

type PointerSettings = Pick<RecordingDefaults, 'trackPointer' | 'includeCursor'>;

export function pointerChoiceOf({ trackPointer, includeCursor }: PointerSettings): PointerChoice {
  return trackPointer ? 'smooth' : includeCursor ? 'plain' : 'hidden';
}

export function pointerSettings(choice: PointerChoice): PointerSettings {
  return { trackPointer: choice === 'smooth', includeCursor: choice !== 'hidden' };
}
