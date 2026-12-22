import { openOrderedFrameSource } from './export-video-decoder';

/** The thumbnail's size, 16:9: sharp in the list's tiles on a display scaled to 250%. */
const THUMBNAIL_SIZE = Object.freeze({ width: 640, height: 360 });

/** JPEG qualities to try, until the picture is small enough to keep. */
const QUALITIES = [0.82, 0.6, 0.35] as const;

export interface ThumbnailRequest {
  readonly mediaUrl: string;
  /** Where in the recording to take the picture from. */
  readonly atUs: number;
  /** The most bytes a thumbnail may have. */
  readonly maxBytes: number;
}

/** A small JPEG of the recording at `atUs`, or null when it cannot be decoded here. */
export type ThumbnailResponse = { readonly jpeg: ArrayBuffer | null };

const scope = self as unknown as {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<ThumbnailRequest>) => void,
  ): void;
  postMessage(message: ThumbnailResponse, transfer?: Transferable[]): void;
};

async function thumbnail({
  mediaUrl,
  atUs,
  maxBytes,
}: ThumbnailRequest): Promise<ArrayBuffer | null> {
  const source = await openOrderedFrameSource(mediaUrl).catch(() => undefined);
  if (source === undefined) {
    return null;
  }
  try {
    const frame = await source.frameAt(atUs);
    const { width, height } = THUMBNAIL_SIZE;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: false });
    if (context === null) {
      frame.close();
      return null;
    }
    // The whole picture, letterboxed on the app's own dark.
    context.fillStyle = '#171717';
    context.fillRect(0, 0, width, height);
    const scale = Math.min(width / frame.displayWidth, height / frame.displayHeight);
    const drawn = { w: frame.displayWidth * scale, h: frame.displayHeight * scale };
    context.drawImage(frame, (width - drawn.w) / 2, (height - drawn.h) / 2, drawn.w, drawn.h);
    frame.close();
    for (const quality of QUALITIES) {
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
      if (blob.size <= maxBytes) {
        return await blob.arrayBuffer();
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    source.close();
  }
}

scope.addEventListener('message', (event) => {
  void thumbnail(event.data).then((jpeg) =>
    scope.postMessage({ jpeg }, jpeg === null ? [] : [jpeg]),
  );
});
