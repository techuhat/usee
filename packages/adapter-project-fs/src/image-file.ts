import { readFile, stat } from 'node:fs/promises';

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
  try {
    if ((await stat(file)).size > MAX_IMAGE_BYTES) {
      return err('too-large');
    }
    bytes = await readFile(file);
  } catch {
    return err('unreadable');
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
