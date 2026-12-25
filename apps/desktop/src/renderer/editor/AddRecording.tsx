import { useId, useRef, useState } from 'react';
import { useStore } from 'zustand';

import type { ProjectSummary } from '@usee/contracts';

import { formatMoment } from '../recording/format';
import type { PlaybackStore } from './playback-store';
import type { ProjectStore } from './project-store';
import { Icon } from './ui';

/** Puts another recording after the end of the open one: its button, and the list it opens. */
export function AddRecording({
  store,
  playback,
}: {
  readonly store: ProjectStore;
  readonly playback: PlaybackStore;
}) {
  const openPath = useStore(store, (state) => state.openPath);
  const recent = useStore(store, (state) => state.recent);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  /** The recording on its way in, and the last one that arrived. */
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const others = recent.filter(({ projectPath }) => projectPath !== openPath);

  const add = async ({ projectPath, title }: ProjectSummary) => {
    if (adding !== null) {
      return;
    }
    const joinUs = store.getState().project?.durationUs ?? 0;
    setAdded(null);
    setAdding(projectPath);
    await store.getState().appendRecording(projectPath);
    setAdding(null);
    list.current?.hidePopover(); // the keyboard goes back to the button with it
    if (store.getState().error === undefined) {
      setAdded(title);
      playback.getState().setPlaying(false);
      playback.getState().seek(joinUs);
    }
  };

  return (
    <div
      className="add-recording"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation(); // the editor would clear its selection
        }
      }}
    >
      <p className="visually-hidden" role="status">
        {added !== null && `${added} is added after the end.`}
      </p>
      <button
        type="button"
        className="ghost"
        title="Add another recording after the end"
        popoverTarget={listId}
      >
        <Icon name="plus" />
        Add recording
      </button>
      <div
        ref={list}
        id={listId}
        popover="auto"
        className="recording-picker"
        role="dialog"
        aria-label="Add a recording after the end"
        onBeforeToggle={(event) => {
          if (event.newState === 'open') {
            setOpen(true);
            void store.getState().refreshRecent();
          }
        }}
        // Once it has closed: the keyboard can go back only from a list that is still there.
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        {open && (
          <>
            <p className="note">
              {others.length === 0
                ? 'There is no other recording yet. Record the next take, and it is listed here.'
                : 'It goes after the end, as it was edited.'}
            </p>
            <ul>
              {others.map((recording) => (
                <li key={recording.projectPath}>
                  <button
                    type="button"
                    className="ghost"
                    aria-busy={adding === recording.projectPath}
                    onClick={() => void add(recording)}
                  >
                    {recording.thumbnail === undefined ? (
                      <span className="recording-picker-picture">
                        <Icon name="library" />
                      </span>
                    ) : (
                      <img className="recording-picker-picture" src={recording.thumbnail} alt="" />
                    )}
                    <span className="row-text">
                      <span>{recording.title}</span>
                      <span className="note">
                        {adding === recording.projectPath
                          ? 'Adding…'
                          : formatMoment(recording.modifiedAt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
