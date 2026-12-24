import { useEffect, useId, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import type {
  ExportRuntimeStatusDto,
  NewProjectDefaults,
  RecordingDefaults,
} from '@usee/contracts';

import { CommitSlider } from '../editor/controls';
import { EXPORT_QUALITIES, type ExportPresetId } from '../editor/export-qualities';
import { HighlightInks } from '../editor/highlights';
import { EDITOR_SHORTCUTS, ShortcutList } from '../editor/shortcuts';
import { Row, Segmented, Select, Swatches, Switch, type Choice } from '../editor/ui';
import { messageFor } from '../messages';
import { STOP_KEYS } from '../recording/format';
import { POINTER_CHOICES, pointerChoiceOf, pointerSettings } from '../recording/pointer-choice';
import { FRAME_RATES } from '../recording/RecordingPanel';
import type { RuntimeInfoState } from '../runtime/use-runtime-info';
import { DEFAULT_TURN, HighlightRow } from './LookChoices';
import { canvasForLook, LOOK_SWATCHES, lookOf } from './looks';
import type { SettingsStore } from './settings-store';

const QUALITIES: readonly Choice<ExportPresetId>[] = EXPORT_QUALITIES.map(({ id, label }) => ({
  value: id,
  label,
}));

/** A group of settings: what they are for on the left, the settings themselves on the right. */
function Group({
  title,
  note,
  children,
}: {
  readonly title: string;
  readonly note?: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="setting-group" aria-labelledby={id}>
      <header>
        <h3 id={id}>{title}</h3>
        {note !== undefined && <p className="note">{note}</p>}
      </header>
      <div className="rows">{children}</div>
    </section>
  );
}

/** Whether export can run on this computer, as the export panel would say it. */
function useExportRuntime(): ExportRuntimeStatusDto | null {
  const [runtime, setRuntime] = useState<ExportRuntimeStatusDto | null>(null);
  useEffect(() => {
    let current = true;
    void window.desktop.getExportQueue().then((result) => {
      if (current && result.ok) {
        setRuntime(result.value.runtime);
      }
    });
    return () => {
      current = false;
    };
  }, []);
  return runtime;
}

function exportStatus(runtime: ExportRuntimeStatusDto | null): string {
  if (runtime === null) {
    return 'Checking the video encoder…';
  }
  if (runtime.available) {
    return 'Ready: H.264 video on your graphics card when it can, AAC audio, in an MP4 file.';
  }
  return runtime.reason === null
    ? 'The approved video encoder is unavailable.'
    : messageFor(`errors.${runtime.reason}`);
}

/** The user's preferences, saved on this computer as they change. */
export function SettingsPage({
  settings,
  runtime,
  onShowWelcome,
}: {
  readonly settings: SettingsStore;
  readonly runtime: RuntimeInfoState;
  /** Opens the welcome tour a first start shows. */
  readonly onShowWelcome: () => void;
}) {
  const current = useStore(settings, (state) => state.settings);
  const error = useStore(settings, (state) => state.error);
  const exportRuntime = useExportRuntime();
  const [folderError, setFolderError] = useState<string | null>(null);
  const { update, dismissError } = settings.getState();

  const head = (
    <header className="page-head">
      <h2>Settings</h2>
      <p className="note">Saved on this computer as you change them.</p>
    </header>
  );
  const problem = error !== undefined && (
    <p className="alert" role="alert">
      {messageFor(error.userMessageKey)} Support reference: {error.correlationId}
      <button type="button" onClick={dismissError}>
        Dismiss
      </button>
    </p>
  );
  if (current === undefined) {
    return (
      <div className="page-body">
        {head}
        {problem}
        {error === undefined && <p className="note">Loading your settings…</p>}
      </div>
    );
  }

  const { recording, newProjects } = current;
  const record = (patch: Partial<RecordingDefaults>) =>
    void update({ recording: { ...recording, ...patch } });
  const looks = (patch: Partial<NewProjectDefaults>) =>
    void update({ newProjects: { ...newProjects, ...patch } });
  const showFolder = async () => {
    setFolderError(null);
    const result = await window.desktop.showProjectsFolder();
    if (!result.ok) {
      setFolderError(messageFor(result.error.userMessageKey));
    }
  };

  return (
    <div className="page-body">
      {head}
      {problem}
      <Group
        title="Recording"
        note="The microphone stays off until you choose one for a recording. usee never saves that choice."
      >
        <Row label="Frame rate">
          <Segmented
            label="Frame rate"
            value={recording.frameRate === 30 ? '30' : '60'}
            choices={FRAME_RATES}
            onChange={(rate) => record({ frameRate: rate === '30' ? 30 : 60 })}
          />
        </Row>
        <Row
          label="Pointer"
          note="Smooth records where the pointer moves, its clicks and its shape, never keystrokes."
        >
          <Select
            label="Pointer"
            value={pointerChoiceOf(recording)}
            options={POINTER_CHOICES}
            onChange={(choice) => record(pointerSettings(choice))}
          />
        </Row>
        <Switch
          label="System audio"
          note="Records what this computer plays, with the microphone when one is on."
          checked={recording.systemAudio === true}
          onChange={(systemAudio) => record({ systemAudio })}
        />
        <Switch
          label="Count down 3 seconds first"
          checked={recording.countdown !== false}
          onChange={(countdown) => record({ countdown })}
        />
        <Switch
          label="Hide usee while recording"
          note={`It stays out of its own recordings. The recording bar, ${STOP_KEYS} and the red dot by the clock still stop them.`}
          checked={recording.hideWhileRecording !== false}
          onChange={(hideWhileRecording) => record({ hideWhileRecording })}
        />
      </Group>

      <Group
        title="New recordings"
        note="Each recording keeps its own copy: changing these never changes one you made before."
      >
        <Row label="Background">
          <Swatches
            label="Background"
            swatches={LOOK_SWATCHES}
            selected={lookOf(newProjects.canvas)}
            onPick={(swatch) => looks({ canvas: canvasForLook(swatch.id) })}
          />
        </Row>
        <Switch
          label="Zoom in on clicks"
          checked={newProjects.autoZoom}
          onChange={(autoZoom) => looks({ autoZoom })}
        />
        <CommitSlider
          label="Zoom depth"
          value={newProjects.zoomScale}
          min={1.2}
          max={4}
          step={0.1}
          format={(value) => `${value.toFixed(1)}×`}
          disabled={!newProjects.autoZoom}
          onCommit={(zoomScale) => looks({ zoomScale })}
        />
        <Switch
          label="3D motion toward each action"
          checked={newProjects.turn3d > 0}
          disabled={!newProjects.autoZoom}
          onChange={(on) => looks({ turn3d: on ? DEFAULT_TURN : 0 })}
        />
        <CommitSlider
          label="3D turn"
          value={newProjects.turn3d}
          min={0.1}
          max={1}
          step={0.05}
          format={(value) => `${Math.round(value * 100)}%`}
          disabled={!newProjects.autoZoom || newProjects.turn3d === 0}
          onCommit={(turn3d) => looks({ turn3d })}
        />
        <HighlightRow
          looks={newProjects}
          onChange={(marked) => void update({ newProjects: marked })}
        />
        {newProjects.highlight !== undefined && (
          <Row label="Highlight colour">
            <HighlightInks
              highlight={newProjects.highlight}
              onChange={(highlight) => looks({ highlight })}
            />
          </Row>
        )}
      </Group>

      <Group title="Automatic camera">
        <Switch
          label="Follow changes on screen"
          note="Besides clicks and where the pointer rests, the camera looks where menus, dialogs and typing change the picture. The editor reads each recording in the background, never keystrokes."
          checked={current.analysis?.pictureFocus === true}
          onChange={(pictureFocus) => void update({ analysis: { pictureFocus } })}
        />
      </Group>

      <Group title="Export" note={exportStatus(exportRuntime)}>
        <Row label="Quality">
          <Segmented
            label="Quality"
            value={current.export.presetId}
            choices={QUALITIES}
            onChange={(presetId) => void update({ export: { presetId } })}
          />
        </Row>
      </Group>

      <Group
        title="Storage"
        note="Each recording is a folder of its own, with its video, sound and pointer data. Nothing is uploaded."
      >
        <Row label="Recordings folder">
          <button type="button" onClick={() => void showFolder()}>
            Show recordings folder
          </button>
        </Row>
        {folderError !== null && (
          <p className="alert" role="alert">
            {folderError}
          </p>
        )}
      </Group>

      <Group title="Keyboard shortcuts" note="In the editor, unless a text field has the focus.">
        <ShortcutList
          shortcuts={[
            ...EDITOR_SHORTCUTS,
            [['Ctrl', 'Shift', 'F10'], 'Stop recording, from any app'],
          ]}
        />
      </Group>

      <Group title="About">
        <Row label="usee">
          <span className="row-value" data-testid="runtime-summary">
            {runtime.status === 'ready' &&
              `Version ${runtime.info.applicationVersion} for ${runtime.info.architecture}, on Electron ${runtime.info.versions.electron}`}
          </span>
        </Row>
        <Row
          label="Privacy"
          note="usee sends nothing off this computer. There is no account, upload or telemetry; recordings stay in Videos\usee, and settings and logs in your app-data folder. The privacy policy, PRIVACY.txt, is in usee's installation folder."
        >
          {null}
        </Row>
        <Row
          label="Licences"
          note="Export uses FFmpeg, licensed under the LGPL 2.1 or later and built from its published source without GPL or non-free parts. Its licence ships beside the app, and those of the other parts are in THIRD-PARTY-NOTICES.txt."
        >
          {null}
        </Row>
        <Row label="Welcome tour">
          <button type="button" onClick={onShowWelcome}>
            Show the welcome tour
          </button>
        </Row>
      </Group>
    </div>
  );
}
