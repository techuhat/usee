import { useState } from 'react';
import { useStore } from 'zustand';

import type { ProjectStore } from '../editor/project-store';
import { ProjectList } from '../editor/ProjectList';
import { Icon } from '../editor/ui';
import { messageFor } from '../messages';

/** Every recording in the projects folder, newest first, with a filter by name. */
export function RecordingsPage({
  store,
  onRecord,
}: {
  readonly store: ProjectStore;
  /** Goes to where a recording is made. */
  readonly onRecord: () => void;
}) {
  const recent = useStore(store, (state) => state.recent);
  const [query, setQuery] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const needle = query.trim().toLocaleLowerCase();
  const shown =
    needle === ''
      ? recent
      : recent.filter((project) => project.title.toLocaleLowerCase().includes(needle));

  const showFolder = async () => {
    setFolderError(null);
    const result = await window.desktop.showProjectsFolder();
    if (!result.ok) {
      setFolderError(messageFor(result.error.userMessageKey));
    }
  };

  return (
    <div className="page-body">
      <header className="page-head">
        <h2>Recordings</h2>
        {recent.length > 0 && (
          <label className="search">
            <Icon name="search" />
            <span className="visually-hidden">Find by name</span>
            <input
              type="search"
              placeholder="Find by name"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        )}
        <button type="button" className="ghost" onClick={() => void showFolder()}>
          <Icon name="folder" />
          Show folder
        </button>
      </header>
      {folderError !== null && (
        <p className="alert" role="alert">
          {folderError}
        </p>
      )}
      <ProjectList
        store={store}
        projects={shown}
        empty={
          recent.length === 0 ? (
            <div className="empty">
              <Icon name="library" />
              <h3>Nothing recorded yet</h3>
              <p className="note">Recordings you make appear here, newest first.</p>
              <button type="button" className="primary" onClick={onRecord}>
                Set one up
              </button>
            </div>
          ) : (
            <p className="note">No recording has that in its name.</p>
          )
        }
      />
    </div>
  );
}
