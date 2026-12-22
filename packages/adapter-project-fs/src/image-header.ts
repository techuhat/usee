/** What an image file says it is, in its first bytes. */
export interface ImageHeader {
  readonly extension: 'jpg' | 'png' | 'webp';
  /** The size it is stored at; a JPEG's metadata may turn it when it is shown. */
  readonly width: number;
  readonly height: number;
}

/**
 * A PNG, JPEG or WebP file's type and size, told from its bytes without
 * decoding the picture, or undefined for anything else. The file comes from
 * outside, so every read stays inside it.
 */
export function readImageHeader(bytes: Uint8Array): ImageHeader | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = pngHeader(view) ?? jpegHeader(view) ?? webpHeader(view);
  return header !== undefined && header.width > 0 && header.height > 0 ? header : undefined;
}

/** Whether the file holds `text`'s characters at `offset`, one byte each. */
function has(view: DataView, offset: number, text: string): boolean {
  return (
    offset + text.length <= view.byteLength &&
    [...text].every((char, index) => view.getUint8(offset + index) === char.charCodeAt(0))
  );
}

function pngHeader(view: DataView): ImageHeader | undefined {
  // The signature, then the IHDR chunk, always first: its length, its name, the size.
  if (!has(view, 0, '\x89PNG\r\n\x1a\n') || !has(view, 12, 'IHDR') || view.byteLength < 24) {
    return undefined;
  }
  return { extension: 'png', width: view.getUint32(16), height: view.getUint32(20) };
}

function jpegHeader(view: DataView): ImageHeader | undefined {
  if (!has(view, 0, '\xff\xd8\xff')) {
    return undefined;
  }
  // Segments follow, each a marker and a length: the first frame header has the size.
  let offset = 2;
  while (offset + 9 <= view.byteLength && view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      offset += 1; // a fill byte
      continue;
    }
    // Below C0 and from D0 to D9 no marker has a length. None belongs here, and a decoder
    // reads on right behind one, where this would skip a frame. DA is the picture itself.
    const length = view.getUint16(offset + 2);
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xda) || length < 2) {
      return undefined;
    }
    // C0-CF are frame headers, but for the tables C4 and CC and the unused C8.
    if (marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const [height, width] = [view.getUint16(offset + 5), view.getUint16(offset + 7)];
      return { extension: 'jpg', width, height };
    }
    offset += 2 + length;
  }
  return undefined;
}

function webpHeader(view: DataView): ImageHeader | undefined {
  if (!has(view, 0, 'RIFF') || !has(view, 8, 'WEBP') || view.byteLength < 30) {
    return undefined;
  }
  // The first chunk's data starts at 20; all of it is little-endian.
  if (has(view, 12, 'VP8 ') && has(view, 23, '\x9d\x01\x2a')) {
    // Fourteen bits a side, under two bits of scaling.
    const [width, height] = [view.getUint16(26, true), view.getUint16(28, true)];
    return { extension: 'webp', width: width & 0x3fff, height: height & 0x3fff };
  }
  if (has(view, 12, 'VP8L') && view.getUint8(20) === 0x2f) {
    const sides = view.getUint32(21, true);
    return {
      extension: 'webp',
      width: (sides & 0x3fff) + 1,
      height: ((sides >>> 14) & 0x3fff) + 1,
    };
  }
  if (has(view, 12, 'VP8X')) {
    const [width, height] = [24, 27].map(
      (at) => view.getUint16(at, true) + (view.getUint8(at + 2) << 16) + 1,
    ) as [number, number];
    return { extension: 'webp', width, height };
  }
  return undefined;
}
