import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { LookChoices } from '../settings/LookChoices';
import type { SettingsStore } from '../settings/settings-store';
import { Brand } from '../shell/Brand';
import { MOTION } from '../shell/motion';
import { AreaScene, AutoZoomScene, FolderScene, LooksScene } from './scenes';

interface Step {
  readonly title: string;
  readonly body: ReactNode;
  readonly scene: (settings: SettingsStore) => ReactNode;
}

const STEPS: readonly Step[] = [
  {
    title: 'Welcome to usee',
    body: (
      <p>
        Record your screen and get a video that looks edited. usee zooms in where you click, smooths
        the pointer and sets the picture on a background, so a demo or a bug report is ready to
        share.
      </p>
    ),
    scene: () => <AutoZoomScene />,
  },
  {
    title: 'Screen, window or area',
    body: (
      <p>
        Record with your microphone and the sound your computer plays, if you want them. After a
        three-second countdown usee steps aside and leaves a small bar to pause, take a screenshot
        or stop. <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F10</kbd> stops it from any app.
      </p>
    ),
    scene: () => <AreaScene />,
  },
  {
    title: 'Your recordings stay with you',
    body: (
      <p>
        Everything stays on this computer: no account, no upload, no telemetry. You choose the
        microphone for each recording, and usee never saves that choice; what the computer plays is
        recorded only once you switch it on. usee records where the pointer moves and clicks, never
        what you type.
      </p>
    ),
    scene: () => <FolderScene />,
  },
  {
    title: 'Choose how recordings start',
    body: (
      <p>
        Every new recording starts with these looks. Change them on Home, or for one recording in
        the editor.
      </p>
    ),
    scene: (settings) => <LooksScene settings={settings} />,
  },
];

const LAST = STEPS.length - 1;
/** How long the tour takes to leave, in milliseconds; styles/welcome.css matches it. */
const CLOSE_MS = 180;

/**
 * The welcome tour a first start opens with, and Settings opens again: a screen
 * of its own with four steps, each a picture and what it shows, the last one
 * choosing the looks new recordings start with. Escape, Skip or Done closes it
 * for good.
 */
export function Welcome({
  settings,
  entranceDelayMs,
  onClose,
}: {
  readonly settings: SettingsStore;
  /** Waits for the startup intro when the tour opens with the app. */
  readonly entranceDelayMs: number;
  readonly onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<'forward' | 'back'>('forward');
  const [closing, setClosing] = useState(false);
  const dialog = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  /** Whether the tour is being used with the keys, which is who the focus ring is for. */
  const withKeys = useRef(false);

  // Focus starts on the way forward and returns to where it was once the tour closes.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => before?.focus();
  }, []);
  useEffect(() => {
    primary.current?.focus({ preventScroll: true, focusVisible: withKeys.current });
  }, [index]);

  const go = (to: number) => {
    if (to < 0 || to > LAST || to === index) {
      return;
    }
    setDirection(to > index ? 'forward' : 'back');
    setIndex(to);
  };
  // The tour is marked seen as it finishes leaving, not as it starts to: marking it at
  // once took it off the screen before it could leave. The wait belongs to this
  // closing, so a tour gone from the screen can never close one opened after it.
  useEffect(() => {
    if (!closing) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      void settings.getState().update({ welcome: { seen: true } });
      onClose();
    }, CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [closing, settings, onClose]);
  const close = () => {
    if (MOTION) {
      setClosing(true);
    } else {
      void settings.getState().update({ welcome: { seen: true } });
      onClose();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    withKeys.current = true;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      keepFocusInside(event, dialog.current);
      return;
    }
    // The arrows belong to a switch or the background swatches while one has focus.
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target !== null && target.closest('[role="radiogroup"], input') !== null) {
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(index - 1);
    }
  };

  const step = STEPS[index];
  if (step === undefined) {
    return null;
  }
  return (
    <section
      ref={dialog}
      className={closing ? 'welcome closing' : 'welcome'}
      style={{ '--welcome-delay': `${String(entranceDelayMs)}ms` } as CSSProperties}
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      onKeyDown={onKeyDown}
    >
      <header className="title-bar">
        <p className="brand">
          <Brand />
        </p>
        <button type="button" className="ghost welcome-skip" onClick={close}>
          Skip
        </button>
      </header>
      <div className="welcome-stage">
        <div key={index} className="viewfinder welcome-picture">
          {step.scene(settings)}
        </div>
        <div className="welcome-side">
          <div key={index} className="welcome-text" data-direction={direction}>
            <h2 id="welcome-title">{step.title}</h2>
            {step.body}
            {index === LAST && <LookChoices settings={settings} />}
          </div>
          <div className="welcome-actions">
            <ol className="welcome-steps" aria-label="Steps">
              {STEPS.map((candidate, at) => (
                <li key={candidate.title}>
                  <button
                    type="button"
                    className="welcome-dot"
                    aria-label={`Step ${String(at + 1)} of ${String(STEPS.length)}: ${candidate.title}`}
                    aria-current={at === index ? 'step' : undefined}
                    onClick={() => go(at)}
                  />
                </li>
              ))}
            </ol>
            <button
              type="button"
              className="ghost"
              disabled={index === 0}
              onClick={() => go(index - 1)}
            >
              Back
            </button>
            <button
              ref={primary}
              type="button"
              className="primary"
              onClick={() => (index === LAST ? close() : go(index + 1))}
            >
              {index === LAST ? 'Done' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Tab and Shift+Tab go round the tour's own controls while it is open. */
function keepFocusInside(event: KeyboardEvent<HTMLElement>, container: HTMLElement | null): void {
  const focusable = container?.querySelectorAll<HTMLElement>(
    'button:not([disabled]):not([tabindex="-1"]), input:not([disabled])',
  );
  const first = focusable?.[0];
  const last = focusable?.[focusable.length - 1];
  if (first === undefined || last === undefined) {
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
