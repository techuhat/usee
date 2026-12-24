import { useStore } from 'zustand';

import type { ProjectStore } from '../editor/project-store';
import { ProjectList } from '../editor/ProjectList';
import { RecordingPanel } from '../recording/RecordingPanel';
import type { RecordingStore } from '../recording/recording-store';
import { RecoveryBanner } from '../recording/RecoveryBanner';
import { useCountdown } from '../recording/use-countdown';
import { LookChoices } from '../settings/LookChoices';
import type { SettingsStore } from '../settings/settings-store';
import { Viewfinder } from './Viewfinder';

/** How many recordings Home shows: one row of them. */
const RECENT = 4;

/** The first page: see and set up the next recording, start it, and get back to recent ones. */
export function HomePage({
  recordingStore,
  projectStore,
  settings,
  onSeeAll,
}: {
  readonly recordingStore: RecordingStore;
  readonly projectStore: ProjectStore;
  readonly settings: SettingsStore;
  readonly onSeeAll: () => void;
}) {
  const recent = useStore(projectStore, (state) => state.recent);
  const defaults = useStore(settings, (state) => state.settings?.recording);
  const countdown = useCountdown(() => void recordingStore.getState().start());
  return (
    <div className="home">
      <RecoveryBanner store={recordingStore} />
      <div className="studio">
        <section className="studio-look" aria-label="How new recordings look">
          <Viewfinder store={recordingStore} settings={settings} countdown={countdown} />
          <LookChoices settings={settings} />
        </section>
        <RecordingPanel
          store={recordingStore}
          countdown={countdown}
          countsDown={defaults?.countdown !== false}
          onDefaults={(recording) =>
            void settings.getState().update({
              recording: { ...settings.getState().settings?.recording, ...recording },
            })
          }
        />
      </div>
      <section aria-labelledby="recent-title">
        <header className="section-line">
          <h2 id="recent-title">Recent</h2>
          {recent.length > RECENT && (
            <button type="button" className="ghost" onClick={onSeeAll}>
              All recordings
            </button>
          )}
        </header>
        <ProjectList
          store={projectStore}
          projects={recent.slice(0, RECENT)}
          empty={<p className="note">Recordings you make appear here.</p>}
        />
      </section>
    </div>
  );
}
