import { useStore } from 'zustand';

import type { ProjectSummary } from '@usee/contracts';

import type { ProjectStore } from './project-store';
import { Icon } from './ui';

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Projects in the recordings folder, newest first: each is a picture that opens it. */
export function ProjectList({
  store,
  projects,
  empty,
}: {
  readonly store: ProjectStore;
  readonly projects: readonly ProjectSummary[];
  /** What to say when there is nothing to list. */
  readonly empty: string;
}) {
  const opening = useStore(store, (state) => state.opening);

  if (projects.length === 0) {
    return <p className="note">{empty}</p>;
  }
  return (
    <ul className="tiles" data-testid="project-list">
      {projects.map((project) => (
        <li key={project.projectPath}>
          <button
            type="button"
            className="tile"
            disabled={opening}
            aria-label={`Open ${project.title}`}
            title={project.title}
            onClick={() => void store.getState().open(project.projectPath)}
          >
            {project.thumbnail === undefined ? (
              <span className="tile-picture" aria-hidden="true">
                <Icon name="library" />
              </span>
            ) : (
              <img className="tile-picture project-thumbnail" src={project.thumbnail} alt="" />
            )}
            <span className="tile-title">{project.title}</span>
            <span className="note">{DATE_FORMAT.format(new Date(project.modifiedAt))}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
