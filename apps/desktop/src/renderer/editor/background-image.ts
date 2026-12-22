import { EXPORT_PRESETS } from '@usee/domain';

import type { PixelSize } from './compositor';

/** No output is larger, so no image background needs more pixels than cover this. */
const LARGEST_OUTPUT = EXPORT_PRESETS['mp4-h264-4k30'].dimensions;

/** The size a picture is reduced to: undefined unless that saves more than half of its pixels. */
export function reducedSize({ width, height }: PixelSize): PixelSize | undefined {
  const scale = Math.max(LARGEST_OUTPUT.width / width, LARGEST_OUTPUT.height / height);
  return scale ** 2 < 0.5
    ? { width: Math.round(width * scale), height: Math.round(height * scale) }
    : undefined;
}

/**
 * Loads an image background for the preview or an export (ADR-015), turned as
 * its metadata says. A picture much larger than any output is reduced here, so
 * its memory and the time to scale it are spent once. Rejects when the image
 * is not there or cannot be decoded.
 */
export async function loadBackgroundImage(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('The background image is missing.');
  }
  const image = await createImageBitmap(await response.blob());
  const size = reducedSize(image);
  const canvas = size && new OffscreenCanvas(size.width, size.height);
  const context = canvas?.getContext('2d');
  if (!canvas || !context) {
    return image;
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.transferToImageBitmap();
}
