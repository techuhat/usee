import { useEffect, useState } from 'react';

import type { DesktopBridge, RecordingState, Result } from '@usee/contracts';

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
    <div className={paused ? 'recording-bar paused' : 'recording-bar'} data-testid="recording-bar">
      <span className="bar-grip" aria-hidden="true" />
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
            <span className="bar-dot" aria-hidden="true" />
            <span className="bar-time">{formatDuration(recording.metrics.elapsedUs)}</span>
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
        className="bar-button"
        aria-label={paused ? 'Resume recording' : 'Pause recording'}
        title={paused ? 'Resume recording' : 'Pause recording'}
        disabled={recording === null || pending}
        onClick={() => void hold(!paused)}
        data-testid="recording-bar-pause"
      >
        {paused ? <ResumeIcon /> : <PauseIcon />}
      </button>
      <button
        type="button"
        className="bar-button"
        aria-label="Take a screenshot"
        title="Take a screenshot of what is recorded"
        disabled={recording === null || pending}
        onClick={() => void screenshot()}
        data-testid="recording-bar-screenshot"
      >
        <ScreenshotIcon />
      </button>
      <button
        type="button"
        className="bar-button bar-stop"
        aria-label="Stop recording"
        title="Stop recording (Ctrl+Shift+F10)"
        disabled={recording === null}
        onClick={() =>
          void bridge.stopRecording().then((stopped) => report('Could not stop', stopped))
        }
        data-testid="recording-bar-stop"
      >
        <span className="bar-stop-glyph" aria-hidden="true" />
        Stop
      </button>
    </div>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
    </svg>
  );
}

function ResumeIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        d="M4.5 2.8v10.4c0 .6.7 1 1.2.6l7.6-5.2a.7.7 0 0 0 0-1.2L5.7 2.2c-.5-.4-1.2 0-1.2.6Z"
        fill="currentColor"
      />
    </svg>
  );
}

function ScreenshotIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    >
      <path d="M2 5.5c0-.8.7-1.5 1.5-1.5h1.8l1-1.5h3.4l1 1.5h1.8c.8 0 1.5.7 1.5 1.5v6.5c0 .8-.7 1.5-1.5 1.5h-9C2.7 13.5 2 12.8 2 12Z" />
      <circle cx="8" cy="8.5" r="2.5" />
    </svg>
  );
}
