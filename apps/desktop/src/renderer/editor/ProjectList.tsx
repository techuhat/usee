import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import type { ProjectSummary } from '@usee/contracts';

import { messageFor } from '../messages';
import { formatMoment } from '../recording/format';
import type { ProjectStore } from './project-store';
import { Icon } from './ui';

/** Projects in the recordings folder, newest first: each is a picture that opens it. */
export function ProjectList({
  store,
  projects,
  empty,
}: {
  readonly store: ProjectStore;
  readonly projects: readonly ProjectSummary[];
  /** What to show when there is nothing to list. */
  readonly empty: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  // The one recording that may be deleted once its question is answered.
  const [asked, setAsked] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<{ title: string; index: number } | null>(null);

  // The keyboard was on the recording that has gone: it goes on from the one now in that place.
  useEffect(() => {
    if (deleted !== null && document.activeElement === document.body) {
      const tiles = list.current?.querySelectorAll<HTMLElement>('.tile');
      tiles?.item(Math.min(deleted.index, tiles.length - 1))?.focus();
    }
  }, [deleted]);

  return (
    <>
      <p className="visually-hidden" role="status">
        {deleted !== null && `${deleted.title} is in the Recycle Bin.`}
      </p>
      {projects.length === 0 ? (
        empty
      ) : (
        <ul ref={list} className="tiles" data-testid="project-list">
          {projects.map((project, index) => (
            <ProjectTile
              key={project.projectPath}
              store={store}
              project={project}
              asking={asked === project.projectPath}
              onAsk={(asking) => setAsked(asking ? project.projectPath : null)}
              onDeleted={() => setDeleted({ title: project.title, index })}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** One recording: its picture opens it, and the button beside its name asks to delete it. */
function ProjectTile({
  store,
  project,
  asking,
  onAsk,
  onDeleted,
}: {
  readonly store: ProjectStore;
  readonly project: ProjectSummary;
  /** Whether it is asking now if it should be deleted. */
  readonly asking: boolean;
  readonly onAsk: (asking: boolean) => void;
  /** Once the recording is in the Recycle Bin and out of the list. */
  readonly onDeleted: () => void;
}) {
  const { projectPath, title, thumbnail, modifiedAt } = project;
  const opening = useStore(store, (state) => state.opening);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const [moving, setMoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // It stays: the keyboard, which was on the answer, is back on the button, enabled again by now.
  useEffect(() => {
    if (problem !== null && document.activeElement === document.body) {
      deleteButton.current?.focus();
    }
  }, [problem]);

  const keep = () => {
    onAsk(false);
    deleteButton.current?.focus();
  };

  const recycle = async () => {
    onAsk(false);
    setMoving(true);
    const result = await store.getState().recycle(projectPath);
    if (result.ok) {
      onDeleted();
      return;
    }
    setMoving(false);
    setProblem(messageFor(result.error.userMessageKey));
  };

  return (
    <li>
      <div className="tile-frame">
        <button
          type="button"
          className="tile"
          disabled={opening || moving}
          aria-label={`Open ${title}`}
          title={title}
          onClick={() => void store.getState().open(projectPath)}
        >
          {thumbnail === undefined ? (
            <span className="tile-picture" aria-hidden="true">
              <Icon name="library" />
            </span>
          ) : (
            <img className="tile-picture project-thumbnail" src={thumbnail} alt="" />
          )}
          <span className="tile-title">{title}</span>
          <span className="note">{formatMoment(modifiedAt)}</span>
        </button>
        <button
          ref={deleteButton}
          type="button"
          className="ghost icon-button tile-delete"
          disabled={opening || moving}
          aria-label={`Delete ${title}`}
          title="Delete"
          onClick={() => {
            setProblem(null);
            onAsk(true);
          }}
        >
          <Icon name="trash" />
        </button>
        {asking && (
          <div
            className="tile-cover"
            role="group"
            aria-label={`Move ${title} to the Recycle Bin?`}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                keep();
              }
            }}
          >
            <p>Move to the Recycle Bin?</p>
            <div className="tile-answers">
              <button type="button" className="ghost" autoFocus onClick={keep}>
                Keep
              </button>
              <button type="button" className="danger" onClick={() => void recycle()}>
                Delete
              </button>
            </div>
          </div>
        )}
        {moving && (
          <div className="tile-cover" role="status">
            <p>Moving…</p>
          </div>
        )}
      </div>
      {problem !== null && (
        <p className="alert" role="alert">
          {problem}
        </p>
      )}
    </li>
  );
}
