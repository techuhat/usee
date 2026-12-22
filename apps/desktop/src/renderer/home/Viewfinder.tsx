import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import type { RecordingState } from '@usee/contracts';

import { formatDuration } from '../recording/format';
import { pointerChoiceOf } from '../recording/pointer-choice';
import type { RecordingStore } from '../recording/recording-store';
import type { Countdown } from '../recording/use-countdown';
import type { SettingsStore } from '../settings/settings-store';
import { LookPreview } from './LookPreview';

/** What is being recorded besides the picture, and what is going wrong, if anything. */
function details(recording: Extract<RecordingState, { phase: 'recording' }>): string {
  const { framesDropped } = recording.metrics;
  return [
    ...(recording.microphone === 'on' ? ['Microphone on'] : []),
    ...(recording.microphone === 'failed' ? ['Microphone stopped'] : []),
    ...(recording.systemAudio ? ['System audio on'] : []),
    ...(framesDropped === 0
      ? []
      : [`${framesDropped} dropped ${framesDropped === 1 ? 'frame' : 'frames'}`]),
  ].join(', ');
}

/** What covers or marks the picture: the countdown, then how the recording is going. */
function status(recording: RecordingState, countdown: Countdown): ReactNode {
  if (countdown.left !== null) {
    return (
      <div className="view-cover" role="status" aria-live="assertive" data-testid="countdown">
        <span className="countdown-number" key={countdown.left}>
          {countdown.left}
        </span>
        <p>Recording starts in {countdown.left}. Escape cancels.</p>
        <button type="button" onClick={countdown.cancel}>
          Cancel
        </button>
      </div>
    );
  }
  switch (recording.phase) {
    case 'preparing':
      return (
        <div className="view-cover" role="status">
          <p>Starting…</p>
        </div>
      );
    case 'recording':
      return (
        <div className="view-live" data-testid="recording-status">
          <span className={recording.paused ? 'live-dot paused' : 'live-dot'} aria-hidden="true" />
          <strong>
            {recording.paused ? 'Paused' : 'Recording'}{' '}
            {formatDuration(recording.metrics.elapsedUs)}
          </strong>
          {details(recording)}
        </div>
      );
    case 'finalizing':
      return (
        <div className="view-cover" role="status">
          <p>Saving the recording…</p>
        </div>
      );
    case 'idle':
    case 'completed':
    case 'failed':
      return null;
  }
}

/**
 * Home's picture of the recording about to be made: the source, the pointer
 * and the looks as they are chosen, then the countdown and the recording's
 * state in the same place.
 */
export function Viewfinder({
  store,
  settings,
  countdown,
}: {
  readonly store: RecordingStore;
  readonly settings: SettingsStore;
  readonly countdown: Countdown;
}) {
  const selection = useStore(store, (state) => state.selection);
  const recording = useStore(store, (state) => state.recording);
  const looks = useStore(settings, (state) => state.settings?.newProjects);
  const { region } = selection;
  return (
    <div className="viewfinder">
      {looks !== undefined && (
        <LookPreview
          looks={looks}
          source={selection.sourceKind}
          pointer={pointerChoiceOf(selection)}
          {...(region === null ? {} : { areaShape: region.width / region.height })}
        />
      )}
      {status(recording, countdown)}
    </div>
  );
}
