/** The frame the video holds now, with its media time; undefined until it has one. */
export function grabFrame(video: HTMLVideoElement): VideoFrame | undefined {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    return undefined;
  }
  try {
    return new VideoFrame(video);
  } catch {
    return undefined;
  }
}

/**
 * Until when `frame` is shown: a recording has a frame for each change of the
 * screen, which stays until the next (ADR-017). `durationUs` is for a frame
 * that does not say how long it lasts.
 */
export function frameEndUs(frame: VideoFrame, durationUs: number): number {
  return frame.timestamp + (frame.duration ?? durationUs);
}

/**
 * Whether `frame` is the one shown at `positionUs`. It looks half a
 * millisecond on, as a time rounded to just before a frame stands for it.
 */
export function isFrameAt(frame: VideoFrame, positionUs: number, durationUs: number): boolean {
  const atUs = positionUs + 500;
  return frame.timestamp <= atUs && atUs < frameEndUs(frame, durationUs);
}

/** Lets other tasks run. A timer would take a second or more while the window is minimized. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** How long a frame other than the one sought is waited past; an idle machine took up to 8 ms. */
const SETTLE_MS = 500;
/** How long a video may take to have any frame at all. */
const FIRST_FRAME_MS = 5_000;

/**
 * The frame a paused video was sought to. A seek can report itself done some
 * milliseconds before its frame is there, while the video still holds the one
 * from before it, or none when it was just opened. Where the recording has no
 * frame that near, this gives the one the video holds.
 */
export async function soughtFrame(
  video: HTMLVideoElement,
  durationUs: number,
  signal: AbortSignal,
): Promise<VideoFrame> {
  const start = performance.now();
  for (;;) {
    const frame = grabFrame(video);
    const waitedMs = performance.now() - start;
    if (
      frame !== undefined &&
      (isFrameAt(frame, video.currentTime * 1_000_000, durationUs) || waitedMs > SETTLE_MS)
    ) {
      return frame;
    }
    frame?.close();
    if (signal.aborted || waitedMs > FIRST_FRAME_MS) {
      throw new Error('The source video could not be decoded.');
    }
    await nextTask();
  }
}
