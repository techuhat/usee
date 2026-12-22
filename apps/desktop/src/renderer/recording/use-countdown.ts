import { useEffect, useRef, useState } from 'react';

/** Seconds counted down before a recording starts, when the settings ask for it. */
const COUNTDOWN_SECONDS = 3;

export interface Countdown {
  /** Seconds left before the recording starts; null when not counting. */
  readonly left: number | null;
  readonly begin: () => void;
  readonly cancel: () => void;
}

/** Counts down and then calls `onEnd`; Escape or `cancel` stops it first. */
export function useCountdown(onEnd: () => void): Countdown {
  const [left, setLeft] = useState<number | null>(null);
  const latest = useRef(onEnd);
  useEffect(() => {
    latest.current = onEnd;
  });

  useEffect(() => {
    if (left === null) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      if (left > 1) {
        setLeft(left - 1);
      } else {
        setLeft(null);
        latest.current();
      }
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [left]);

  const counting = left !== null;
  useEffect(() => {
    if (!counting) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLeft(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [counting]);

  return { left, begin: () => setLeft(COUNTDOWN_SECONDS), cancel: () => setLeft(null) };
}
