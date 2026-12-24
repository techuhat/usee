import { describe, expect, it } from 'vitest';

import { createExportPace } from './export-pace';

function paceOf() {
  const now = { throttled: true, awake: 0 };
  const calls: boolean[] = [];
  const pace = createExportPace({
    throttlePage: (allowed) => {
      now.throttled = allowed;
      calls.push(allowed);
    },
    stayAwake: () => {
      now.awake += 1;
      return () => {
        now.awake -= 1;
      };
    },
  });
  return { now, calls, pace };
}

describe('the pace of an export', () => {
  it('keeps the page at its speed and the computer awake for as long as an export runs', () => {
    const { now, pace } = paceOf();
    pace.exporting(true);
    expect(now).toEqual({ throttled: false, awake: 1 });
    pace.exporting(false);
    expect(now).toEqual({ throttled: true, awake: 0 });
    // The next export in the queue.
    pace.exporting(true);
    expect(now).toEqual({ throttled: false, awake: 1 });
  });

  it('gives way to a recording, and goes on at its speed after it', () => {
    const { now, pace } = paceOf();
    pace.exporting(true);
    pace.recording(true);
    expect(now).toEqual({ throttled: true, awake: 1 });
    pace.recording(false);
    expect(now).toEqual({ throttled: false, awake: 1 });
  });

  it('leaves the page alone unless something changes, as each call wakes a hidden one', () => {
    const { calls, pace } = paceOf();
    // The recording's state arrives several times a second.
    pace.recording(true);
    pace.recording(true);
    pace.recording(false);
    expect(calls).toEqual([]);
    pace.exporting(true);
    pace.recording(true);
    pace.recording(true);
    expect(calls).toEqual([false, true]);
  });
});
