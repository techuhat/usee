import { useEffect, useState } from 'react';

import { Brand } from './Brand';
import { MOTION } from './motion';

/** How long the intro plays, in milliseconds; styles/shell.css times its steps within it. */
export const INTRO_MS = 1250;

/**
 * As the window opens, usee's mark draws itself once in the middle of it: the
 * plate, the lens ring, then the tally light coming on. It then takes its place
 * in the title bar as the app shows through. It never takes a click, and it
 * does not play when Windows asks for less motion.
 */
export function StartupIntro() {
  const [playing, setPlaying] = useState(MOTION);
  useEffect(() => {
    if (!playing) {
      return undefined;
    }
    const timer = window.setTimeout(() => setPlaying(false), INTRO_MS);
    return () => window.clearTimeout(timer);
  }, [playing]);

  if (!playing) {
    return null;
  }
  return (
    <div className="startup-intro" aria-hidden="true">
      <p className="brand">
        <Brand />
      </p>
    </div>
  );
}
