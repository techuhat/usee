import type { RecordingState } from '@usee/contracts';

/**
 * The light of a running recording. It blinks as the time beside it goes on to
 * the next second. An animation would have Windows draw the screen anew for
 * each of its pictures, and the recording take each of them (ADR-020).
 */
export function LiveDot({
  recording,
}: {
  readonly recording: Pick<Extract<RecordingState, { phase: 'recording' }>, 'paused' | 'metrics'>;
}) {
  const seconds = Math.floor(recording.metrics.elapsedUs / 1_000_000);
  const light = recording.paused ? ' paused' : seconds % 2 === 1 ? ' dim' : '';
  return <span className={`live-dot${light}`} aria-hidden="true" />;
}
