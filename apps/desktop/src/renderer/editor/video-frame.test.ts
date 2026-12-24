import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isFrameAt, soughtFrame } from './video-frame';

const FRAME_US = 16_667;

/** A frame at a time, and how long it says it lasts, which some do not. */
interface Held {
  readonly timestamp: number;
  readonly duration: number | null;
}
const held = (timestamp: number, duration: number | null = null): Held => ({ timestamp, duration });

/** How many of the frames taken from a video were freed. */
let freed = 0;
/** How much later each look at the clock finds it. */
let tickMs = 0;

class Frame implements Held {
  readonly timestamp: number;
  readonly duration: number | null;

  constructor(video: { readonly held: Held | undefined }) {
    const { held } = video;
    if (held === undefined) {
      throw new DOMException('The video has no picture yet.', 'InvalidStateError');
    }
    this.timestamp = held.timestamp;
    this.duration = held.duration;
  }

  close(): void {
    freed += 1;
  }
}

/** A video sought to `positionUs`, which holds one of `frames` after another, then the last. */
function sought(positionUs: number, frames: readonly (Held | undefined)[]): HTMLVideoElement {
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
  const at = (frame: Held, positionUs: number) =>
    isFrameAt(frame as VideoFrame, positionUs, FRAME_US);

  it('takes the frame shown at a position, not the one before or after it', () => {
    expect(at(held(300_000), 300_000)).toBe(true);
    expect(at(held(300_000), 310_000)).toBe(true);
    expect(at(held(300_000), 320_000)).toBe(false);
    expect(at(held(300_000), 290_000)).toBe(false);
  });

  it('knows how long a frame of a still screen stays', () => {
    const still = held(300_000, 3_000_000);
    expect(at(still, 1_700_000)).toBe(true);
    expect(at(still, 3_299_000)).toBe(true);
    expect(at(still, 3_300_000)).toBe(false);
  });

  it('takes a time rounded to just before a frame for that frame', () => {
    expect(at(held(300_000, 100_000), 299_999.7)).toBe(true);
    expect(at(held(200_000, 100_000), 299_999.7)).toBe(false);
  });
});

describe('soughtFrame', () => {
  const running = new AbortController().signal;

  it('waits for the frame sought, past a video without one and the frame from before', async () => {
    const before = held(250_000);
    const video = sought(300_000, [undefined, undefined, before, before, held(300_000)]);
    const frame = await soughtFrame(video, FRAME_US, running);
    expect(frame.timestamp).toBe(300_000);
    expect(freed).toBe(2);
  });

  it('takes a frame that stays past the position without waiting for another', async () => {
    const video = sought(2_000_000, [held(300_000, 3_000_000), held(9_000_000)]);
    expect((await soughtFrame(video, FRAME_US, running)).timestamp).toBe(300_000);
  });

  it('takes the frame there when the recording has none nearer', async () => {
    tickMs = 100;
    const frame = await soughtFrame(sought(300_000, [held(200_000)]), FRAME_US, running);
    expect(frame.timestamp).toBe(200_000);
  });

  it('gives up on a video that never has one, or once the export has ended', async () => {
    const empty = sought(0, [undefined]);
    await expect(soughtFrame(empty, FRAME_US, AbortSignal.abort())).rejects.toThrow('decoded');
    tickMs = 1_000;
    await expect(soughtFrame(empty, FRAME_US, running)).rejects.toThrow('decoded');
  });
});
