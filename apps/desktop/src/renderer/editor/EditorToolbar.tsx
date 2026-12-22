import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import type { CameraPreset } from '@usee/domain';

import { DEFAULT_CAMERA_MOVE } from './camera-moves';
import type { PlaybackStore } from './playback-store';
import { formatTimecode } from './timecode';
import { Icon, type IconName } from './ui';

export type AddedEffect = 'zoom' | 'blur' | 'annotation';

/** A tool: its icon, with its short name beside it where the toolbar has the room. */
function Tool({
  icon,
  label,
  name,
  hint,
  keys,
  onClick,
}: {
  readonly icon: IconName;
  readonly label: string;
  /** What it does, said whole; it holds the short name. */
  readonly name: string;
  readonly hint: string;
  readonly keys?: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="ghost tool"
      aria-label={name}
      aria-keyshortcuts={keys}
      title={keys === undefined ? hint : `${hint} (${keys})`}
      onClick={onClick}
    >
      <Icon name={icon} />
      <span className="tool-label">{label}</span>
    </button>
  );
}

function PlayheadTime({ playback }: { readonly playback: PlaybackStore }) {
  const playheadUs = useStore(playback, (state) => state.playheadUs);
  return (
    <span className="timecode" data-testid="timecode" title="Playhead">
      {formatTimecode(playheadUs)}
    </span>
  );
}

/**
 * The bar between the picture and the timeline: what can be added at the
 * playhead, playback in the middle, and what cuts and zooms the timeline.
 */
export function EditorToolbar({
  playback,
  durationUs,
  onTogglePlay,
  onAdd,
  onSplit,
  removeLabel,
  onRemove,
  zoomButtons,
}: {
  readonly playback: PlaybackStore;
  readonly durationUs: number;
  readonly onTogglePlay: () => void;
  readonly onAdd: (kind: AddedEffect, move?: CameraPreset) => void;
  readonly onSplit: () => void;
  /** What Delete does to what is selected; undefined with nothing to delete. */
  readonly removeLabel: string | undefined;
  readonly onRemove: () => void;
  readonly zoomButtons: ReactNode;
}) {
  const playing = useStore(playback, (state) => state.playing);
  return (
    <div className="editor-toolbar">
      <div className="tool-group" role="group" aria-label="Add at the playhead">
        <Tool
          icon="zoom"
          label="Zoom"
          name="Add zoom"
          hint="Add a zoom at the playhead"
          keys="Z"
          onClick={() => onAdd('zoom')}
        />
        <Tool
          icon="cube"
          label="3D zoom"
          name="Add 3D zoom"
          hint="Add a zoom that swings in 3D at the playhead; the 3D camera tab has more moves"
          onClick={() => onAdd('zoom', DEFAULT_CAMERA_MOVE)}
        />
        <Tool
          icon="blur"
          label="Blur"
          name="Add blur"
          hint="Add a blur at the playhead"
          keys="B"
          onClick={() => onAdd('blur')}
        />
        <Tool
          icon="text"
          label="Annotate"
          name="Annotate"
          hint="Add words, an arrow or a box at the playhead"
          keys="T"
          onClick={() => onAdd('annotation')}
        />
      </div>

      <div className="transport" role="group" aria-label="Playback">
        <PlayheadTime playback={playback} />
        <button
          type="button"
          className="primary play-button"
          onClick={onTogglePlay}
          aria-label={playing ? 'Pause' : 'Play'}
          title={playing ? 'Pause (Space)' : 'Play (Space)'}
          aria-keyshortcuts="Space"
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <span className="timecode" title="Length">
          {formatTimecode(durationUs)}
        </span>
      </div>

      <div className="tool-group">
        <Tool
          icon="split"
          label="Split"
          name="Split"
          hint="Split the clip at the playhead"
          keys="S"
          onClick={onSplit}
        />
        <button
          type="button"
          className="ghost icon-button"
          aria-label={removeLabel ?? 'Delete'}
          title={`${removeLabel ?? 'Delete what is selected'} (Delete)`}
          aria-keyshortcuts="Delete"
          disabled={removeLabel === undefined}
          onClick={onRemove}
        >
          <Icon name="trash" />
        </button>
        {zoomButtons}
      </div>
    </div>
  );
}
