import { useEffect, useState } from 'react';

import type { DesktopBridge, RecordingState, Result } from '@usee/contracts';

import { Icon } from '../editor/ui';
import { messageFor } from '../messages';
import { formatDuration } from './format';

type RecordingBarBridge = Pick<
  DesktopBridge,
  | 'getRecordingState'
  | 'onRecordingStateChanged'
  | 'pauseRecording'
  | 'resumeRecording'
  | 'takeRecordingScreenshot'
  | 'stopRecording'
>;

/**
 * What a button did, or that it could not, in place of the time for a moment.
 * The bar has room for a few words only; the whole message is the detail.
 */
interface Note {
  readonly text: string;
  readonly detail: string;
  readonly error: boolean;
}

/**
 * The recording bar (ADR-014). It fills its own small window, which Windows
 * leaves out of the recording, and controls the recording from there: pause
 * and resume, a screenshot of what is recorded, and stop. Clicking it does not
 * take the focus from the app being recorded.
 */
export function RecordingBar({ bridge }: { readonly bridge: RecordingBarBridge }) {
  const [state, setState] = useState<RecordingState | null>(null);
  /** Pause and screenshot wait for each other; Stop never waits. */
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    let heard = false;
    const unsubscribe = bridge.onRecordingStateChanged((next) => {
      heard = true;
      setState(next);
    });
    void bridge.getRecordingState().then((result) => {
      if (result.ok && !heard) {
        setState(result.value);
      }
    });
    return unsubscribe;
  }, [bridge]);

  useEffect(() => {
    if (note === null) {
      return;
    }
    const timer = window.setTimeout(() => setNote(null), note.error ? 5000 : 2500);
    return () => window.clearTimeout(timer);
  }, [note]);

  const report = (text: string, result: Result<unknown>) => {
    if (!result.ok) {
      const { userMessageKey, correlationId } = result.error;
      const detail = `${messageFor(userMessageKey)} Support reference: ${correlationId}`;
      setNote({ text, detail, error: true });
    }
  };

  const hold = async (paused: boolean) => {
    setPending(true);
    const held = await (paused ? bridge.pauseRecording() : bridge.resumeRecording());
    setPending(false);
    report(paused ? 'Could not pause' : 'Could not resume', held);
  };

  const screenshot = async () => {
    setPending(true);
    const saved = await bridge.takeRecordingScreenshot();
    setPending(false);
    if (saved.ok) {
      setNote({ text: 'Screenshot saved', detail: saved.value.path, error: false });
    } else {
      report('Screenshot not saved', saved);
    }
  };

  const recording = state?.phase === 'recording' ? state : null;
  const paused = recording?.paused === true;

  return (
    <div className="recording-bar" data-testid="recording-bar">
      <span className="bar-grip">
        <Icon name="grip" />
      </span>
      <p
        className={note?.error === true ? 'bar-readout bar-error' : 'bar-readout'}
        role="status"
        aria-live="polite"
        title={note?.detail}
        data-testid="recording-bar-readout"
      >
        {note !== null ? (
          <>
            <span className="bar-note">{note.text}</span>
            {note.error && <span className="visually-hidden"> {note.detail}</span>}
          </>
        ) : recording !== null ? (
          <>
            <span className={paused ? 'live-dot paused' : 'live-dot'} aria-hidden="true" />
            <span>{formatDuration(recording.metrics.elapsedUs)}</span>
            {paused && <span className="bar-state">Paused</span>}
          </>
        ) : state?.phase === 'finalizing' ? (
          'Saving…'
        ) : (
          'Starting…'
        )}
      </p>
      <button
        type="button"
        className="icon-button"
        aria-label={paused ? 'Resume recording' : 'Pause recording'}
        title={paused ? 'Resume recording' : 'Pause recording'}
        disabled={recording === null || pending}
        onClick={() => void hold(!paused)}
        data-testid="recording-bar-pause"
      >
        <Icon name={paused ? 'play' : 'pause'} />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="Take a screenshot"
        title="Take a screenshot of what is recorded"
        disabled={recording === null || pending}
        onClick={() => void screenshot()}
        data-testid="recording-bar-screenshot"
      >
        <Icon name="photo" />
      </button>
      <button
        type="button"
        className="primary bar-stop"
        aria-label="Stop recording"
        title="Stop recording (Ctrl+Shift+F10)"
        disabled={recording === null}
        onClick={() =>
          void bridge.stopRecording().then((stopped) => report('Could not stop', stopped))
        }
        data-testid="recording-bar-stop"
      >
        <span aria-hidden="true" />
        Stop
      </button>
    </div>
  );
}
