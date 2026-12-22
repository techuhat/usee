import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isFrameAt, soughtFrame } from './video-frame';

const FRAME_US = 16_667;

/** How many of the frames taken from a video were freed. */
let freed = 0;
/** How much later each look at the clock finds it. */
let tickMs = 0;

class Frame {
  readonly timestamp: number;

  constructor(video: { readonly held: number | undefined }) {
    const { held } = video;
    if (held === undefined) {
      throw new DOMException('The video has no picture yet.', 'InvalidStateError');
    }
    this.timestamp = held;
  }

  close(): void {
    freed += 1;
  }
}

/** A video sought to `positionUs`, which holds one of `frames` after another, then the last. */
function sought(positionUs: number, frames: readonly (number | undefined)[]): HTMLVideoElement {
  let looks = 0;
  return {
    readyState: 4,
    currentTime: positionUs / 1_000_000,
    get held() {
      looks += 1;
      return frames[Math.min(looks, frames.length) - 1];
    },
  } as unknown as HTMLVideoElement;
}

beforeEach(() => {
  freed = 0;
  tickMs = 0;
  let nowMs = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (nowMs += tickMs));
  vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
  vi.stubGlobal('VideoFrame', Frame);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('isFrameAt', () => {
  it('takes the frame shown at a position, not the one before or after it', () => {
    expect(isFrameAt(300_000, 300_000, FRAME_US)).toBe(true);
    expect(isFrameAt(300_000, 310_000, FRAME_US)).toBe(true);
    expect(isFrameAt(300_000, 320_000, FRAME_US)).toBe(false);
    expect(isFrameAt(300_000, 290_000, FRAME_US)).toBe(false);
  });
});

describe('soughtFrame', () => {
  const running = new AbortController().signal;

  it('waits for the frame sought, past a video without one and the frame from before', async () => {
    const video = sought(300_000, [undefined, undefined, 250_000, 250_000, 300_000]);
    const frame = await soughtFrame(video, FRAME_US, running);
    expect(frame.timestamp).toBe(300_000);
    expect(freed).toBe(2);
  });

  it('takes the frame there when the recording has none nearer', async () => {
    tickMs = 100;
    const frame = await soughtFrame(sought(300_000, [200_000]), FRAME_US, running);
    expect(frame.timestamp).toBe(200_000);
  });

  it('gives up on a video that never has one, or once the export has ended', async () => {
    const empty = sought(0, [undefined]);
    await expect(soughtFrame(empty, FRAME_US, AbortSignal.abort())).rejects.toThrow('decoded');
    tickMs = 1_000;
    await expect(soughtFrame(empty, FRAME_US, running)).rejects.toThrow('decoded');
  });
});
