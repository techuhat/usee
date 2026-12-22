import { useStore } from 'zustand';

import { WINDOW_GROUND } from '@usee/contracts';

import { formatDuration } from '../recording/format';
import type { RecordingStore } from '../recording/recording-store';
import { Brand } from './Brand';

export type Page = 'home' | 'recordings' | 'settings';

export const PAGES: readonly { readonly id: Page; readonly label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'recordings', label: 'Recordings' },
  { id: 'settings', label: 'Settings' },
];

/**
 * The window's title bar: the app's name, its pages, and a recording's state
 * while another page is shown. The window moves by it, and Windows draws its
 * caption buttons on the colour the `theme-color` here names (main-window.ts).
 */
export function TopBar({
  page,
  onNavigate,
  recordingStore,
}: {
  readonly page: Page;
  readonly onNavigate: (page: Page) => void;
  readonly recordingStore: RecordingStore;
}) {
  const recording = useStore(recordingStore, (state) => state.recording);
  return (
    <header className="title-bar">
      <meta
        name="theme-color"
        content={WINDOW_GROUND.light}
        media="(prefers-color-scheme: light)"
      />
      <meta name="theme-color" content={WINDOW_GROUND.dark} media="(prefers-color-scheme: dark)" />
      <h1 className="brand">
        <Brand />
      </h1>
      <nav aria-label="Main">
        <ul className="nav">
          {PAGES.map(({ id, label }) => (
            <li key={id}>
              <button
                type="button"
                className="nav-item"
                aria-current={page === id ? 'page' : undefined}
                onClick={() => onNavigate(id)}
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {recording.phase === 'recording' && page !== 'home' && (
        <button
          type="button"
          className="live-chip"
          title="Go to the recording"
          onClick={() => onNavigate('home')}
        >
          <span className={recording.paused ? 'live-dot paused' : 'live-dot'} aria-hidden="true" />
          {recording.paused ? 'Paused' : 'Recording'} {formatDuration(recording.metrics.elapsedUs)}
        </button>
      )}
    </header>
  );
}
