/** Keys, and what they do; keys in one entry are pressed together, or are two of a kind. */
export type Shortcut = readonly [keys: readonly string[], action: string];

/** The editor's keys (EditorView). */
export const EDITOR_SHORTCUTS: readonly Shortcut[] = [
  [['Space'], 'Play or pause'],
  [['S'], 'Split the clip at the playhead'],
  [['Z'], 'Add a zoom at the playhead'],
  [['B'], 'Add a blur at the playhead'],
  [['T'], 'Add an annotation at the playhead'],
  [['Delete'], 'Remove what is selected'],
  [['['], 'Start the clip at the playhead'],
  [[']'], 'End the clip at the playhead'],
  [['←', '→'], 'Move by a frame'],
  [['Shift', '←', '→'], 'Move by a second'],
  [['Ctrl', 'Z'], 'Undo'],
  [['Ctrl', 'Shift', 'Z'], 'Redo'],
  [['Ctrl', 'Wheel'], 'Zoom the timeline'],
];

export function ShortcutList({ shortcuts }: { readonly shortcuts: readonly Shortcut[] }) {
  return (
    <dl className="shortcuts">
      {shortcuts.map(([keys, action]) => (
        <div key={action}>
          <dt>
            {keys.map((key) => (
              <kbd key={key}>{key}</kbd>
            ))}
          </dt>
          <dd>{action}</dd>
        </div>
      ))}
    </dl>
  );
}
