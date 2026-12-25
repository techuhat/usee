import { useStore } from 'zustand';

import type { CaptureSource, RecordingDefaults, RecordingState } from '@usee/contracts';

import { Icon, Row, Segmented, Select, Switch, type Choice, type Option } from '../editor/ui';
import { messageFor } from '../messages';
import { formatDuration, STOP_KEYS } from './format';
import { POINTER_CHOICES, pointerChoiceOf, pointerSettings } from './pointer-choice';
import {
  captureSourceOf,
  displaysFor,
  type RecordingSelection,
  type RecordingStore,
} from './recording-store';
import type { Countdown } from './use-countdown';

const SOURCE_KINDS: readonly Choice<CaptureSource['kind']>[] = [
  { value: 'display', label: 'Screen', title: 'Record a whole screen' },
  { value: 'window', label: 'Window', title: 'Record one app window' },
  { value: 'region', label: 'Area', title: 'Record part of a screen' },
];

export const FRAME_RATES: readonly Choice<'30' | '60'>[] = [
  { value: '30', label: '30 fps', title: 'Smaller files' },
  { value: '60', label: '60 fps', title: 'Smoother motion' },
];

const NO_MICROPHONE: Option = { value: '', label: 'None' };

/** What to know now, under the button: how the last recording ended, or a hint for this one. */
function hintFor(recording: RecordingState, selection: RecordingSelection): string {
  if (recording.phase === 'completed') {
    const { durationUs, framesDropped } = recording;
    const dropped =
      framesDropped === 0
        ? ''
        : ` ${framesDropped} ${framesDropped === 1 ? 'frame was' : 'frames were'} dropped.`;
    return `Saved ${formatDuration(durationUs)} of video.${dropped}`;
  }
  return selection.systemAudio && selection.audioInputId !== null
    ? 'Use headphones, or the microphone records the speakers a second time.'
    : `Stays on this computer. ${STOP_KEYS} stops it from any app.`;
}

/**
 * Sets a recording up, starts it and stops it. What to record (a screen, one
 * window or an area of a screen) and the microphone are chosen for each
 * recording; the system audio, pointer and frame rate choices are remembered
 * as the defaults (`onDefaults`). `countdown`, when there is one, gives time
 * to get to what will be recorded.
 */
export function RecordingPanel({
  store,
  countdown,
  countsDown,
  onDefaults,
}: {
  readonly store: RecordingStore;
  readonly countdown: Countdown;
  /** Whether a recording waits for the countdown. */
  readonly countsDown: boolean;
  readonly onDefaults: (defaults: RecordingDefaults) => void;
}) {
  const sources = useStore(store, (state) => state.sources);
  const selection = useStore(store, (state) => state.selection);
  const recording = useStore(store, (state) => state.recording);
  const busy = useStore(store, (state) => state.busy);
  const actionError = useStore(store, (state) => state.actionError);
  const { select, refreshSources, chooseRegion, start, stop } = store.getState();

  const active =
    recording.phase === 'preparing' ||
    recording.phase === 'recording' ||
    recording.phase === 'finalizing';
  const locked = active || countdown.left !== null;
  const canStart = !locked && !busy && captureSourceOf(selection) !== undefined;

  const remember = (
    patch: Partial<
      Pick<RecordingSelection, 'frameRate' | 'trackPointer' | 'includeCursor' | 'systemAudio'>
    >,
  ) => {
    select(patch);
    const { frameRate, trackPointer, includeCursor, systemAudio } = { ...selection, ...patch };
    onDefaults({ frameRate, trackPointer, includeCursor, systemAudio });
  };

  const { region } = selection;
  const windows = sources?.windows ?? [];
  return (
    <section className="setup" aria-labelledby="record-title">
      <h2 id="record-title">New recording</h2>
      <Segmented
        label="Record"
        value={selection.sourceKind}
        choices={SOURCE_KINDS}
        disabled={locked}
        onChange={(sourceKind) => {
          select({ sourceKind });
          if (sourceKind === 'window') {
            void refreshSources();
          }
        }}
      />

      <div className="rows">
        {selection.sourceKind === 'window' ? (
          <Row label="Window">
            <Select
              label="Window"
              value={selection.windowId ?? ''}
              options={
                windows.length === 0
                  ? [{ value: '', label: 'No open windows' }]
                  : windows.map(({ id, title, width, height }) => ({
                      value: id,
                      label: `${title}, ${width} × ${height}`,
                    }))
              }
              disabled={locked || windows.length === 0}
              onChange={(windowId) => select({ windowId })}
            />
            <button
              type="button"
              className="ghost icon-button"
              aria-label="Look for windows again"
              title="Look for windows again"
              disabled={locked || busy}
              onClick={() => void refreshSources()}
            >
              <Icon name="refresh" />
            </button>
          </Row>
        ) : (
          <Row label="Screen">
            <Select
              label="Screen"
              value={selection.displayId ?? ''}
              options={displaysFor(selection.sourceKind, sources?.displays ?? []).map(
                ({ id, name, width, height }) => ({
                  value: id,
                  label: `${name}, ${width} × ${height}`,
                }),
              )}
              disabled={locked || sources === undefined}
              onChange={(displayId) => select({ displayId })}
            />
          </Row>
        )}

        {selection.sourceKind === 'region' && (
          <Row label="Area">
            <span className="row-value" data-testid="chosen-area">
              {region !== null && (
                <>
                  {region.width} × {region.height}
                  <span className="visually-hidden">
                    {' '}
                    pixels, from {region.x}, {region.y}
                  </span>
                </>
              )}
            </span>
            <button
              type="button"
              disabled={locked || busy || selection.displayId === null}
              onClick={() => void chooseRegion()}
            >
              {region === null ? 'Choose area' : 'Choose again'}
            </button>
          </Row>
        )}

        <Row label="Microphone">
          <Select
            label="Microphone"
            value={selection.audioInputId ?? NO_MICROPHONE.value}
            options={[
              NO_MICROPHONE,
              ...(sources?.audioInputs ?? []).map(({ id, name }) => ({ value: id, label: name })),
            ]}
            disabled={locked || sources === undefined}
            onChange={(id) => select({ audioInputId: id === NO_MICROPHONE.value ? null : id })}
          />
        </Row>
        <Switch
          label="System audio"
          checked={selection.systemAudio}
          disabled={locked}
          onChange={(systemAudio) => remember({ systemAudio })}
        />
        <Row label="Pointer">
          <Select
            label="Pointer"
            value={pointerChoiceOf(selection)}
            options={POINTER_CHOICES}
            disabled={locked}
            onChange={(choice) => remember(pointerSettings(choice))}
          />
        </Row>
        <Row label="Frame rate">
          <Segmented
            label="Frame rate"
            value={selection.frameRate === 30 ? '30' : '60'}
            choices={FRAME_RATES}
            disabled={locked}
            onChange={(rate) => remember({ frameRate: rate === '30' ? 30 : 60 })}
          />
        </Row>
      </div>

      <div className="setup-end">
        {recording.phase === 'failed' ? (
          <div className="alert" role="alert" data-testid="recording-status">
            <p>
              {messageFor(recording.error.userMessageKey)} Support reference:{' '}
              {recording.error.correlationId}
            </p>
            {recording.projectPath !== null && (
              <p>
                What was recorded before the problem was saved to{' '}
                <span className="path">{recording.projectPath}</span>.
              </p>
            )}
          </div>
        ) : (
          actionError !== undefined && (
            <p className="alert" role="alert">
              {messageFor(actionError.userMessageKey)} Support reference:{' '}
              {actionError.correlationId}
            </p>
          )
        )}
        {recording.phase === 'recording' ? (
          <button
            type="button"
            className="record-button stop"
            disabled={busy}
            onClick={() => void stop()}
          >
            <span className="record-glyph" aria-hidden="true" />
            Stop recording
          </button>
        ) : (
          <button
            type="button"
            className="record-button"
            disabled={!canStart}
            onClick={() => (countsDown ? countdown.begin() : void start())}
          >
            <span className="record-glyph" aria-hidden="true" />
            Start recording
          </button>
        )}
        <p className="note">{hintFor(recording, selection)}</p>
      </div>
    </section>
  );
}
