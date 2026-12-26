import { open } from 'node:fs/promises';

import { err, ok, type Result } from '@usee/contracts';

import { readImageHeader, type ImageHeader } from './image-header';

const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
/** This many pixels take 256 MB once decoded. */
const MAX_IMAGE_PIXELS = 8_192 * 8_192;
const MAX_IMAGE_SIDE = 16_384;

export interface ImageFile {
  readonly bytes: Buffer;
  readonly extension: ImageHeader['extension'];
}

/**
 * Reads a whole image file, or says why usee does not take it (ADR-015). It
 * may come from anywhere, so its size is bounded in bytes and, by its own
 * header, in pixels: whoever decodes it is then safe from a small file that
 * unpacks into a huge picture. Nothing here decodes it.
 */
export async function readImageFile(
  file: string,
): Promise<Result<ImageFile, 'too-large' | 'unreadable' | 'unsupported'>> {
  let bytes: Buffer;
  let handle;
  try {
    handle = await open(file, 'r');
    const info = await handle.stat();
    if (!info.isFile()) {
      return err('unreadable');
    }
    if (info.size > MAX_IMAGE_BYTES) {
      return err('too-large');
    }
    const buffer = Buffer.allocUnsafe(Math.min(info.size + 1, MAX_IMAGE_BYTES + 1));
    let total = 0;
    while (total < buffer.byteLength) {
      const { bytesRead } = await handle.read(buffer, total, buffer.byteLength - total, total);
      if (bytesRead === 0) {
        break;
      }
      total += bytesRead;
    }
    if (total > MAX_IMAGE_BYTES) {
      return err('too-large');
    }
    bytes = buffer.subarray(0, total);
  } catch {
    return err('unreadable');
  } finally {
    await handle?.close().catch(() => undefined);
  }
  const header = readImageHeader(bytes);
  if (header === undefined) {
    return err('unsupported');
  }
  const { extension, width, height } = header;
  return width * height > MAX_IMAGE_PIXELS || Math.max(width, height) > MAX_IMAGE_SIDE
    ? err('too-large')
    : ok({ bytes, extension });
}
