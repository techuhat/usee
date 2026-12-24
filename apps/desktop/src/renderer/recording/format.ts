/** `m:ss`, or `h:mm:ss` from one hour, for a duration in microseconds. */
export function formatDuration(durationUs: number): string {
  const totalSeconds = Math.floor(Math.max(0, durationUs) / 1_000_000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

let moments: Intl.DateTimeFormat | undefined;

/** The date and time of something, as this user's Windows writes them. */
export function formatMoment(at: string | number): string {
  moments ??= new Intl.DateTimeFormat(window.desktop.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return moments.format(new Date(at));
}

/** The keys that stop a recording from any app, kept on one line in a sentence. */
export const STOP_KEYS = 'Ctrl\u00a0+\u00a0Shift\u00a0+\u00a0F10';
