import { describe, expect, it } from 'vitest';

import { readImageHeader } from './image-header';

const bytes = (...parts: (string | readonly number[])[]) =>
  Buffer.concat(
    parts.map((part) =>
      typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part),
    ),
  );
const u16 = (value: number) => [value >> 8, value & 0xff];
const u32 = (value: number) => [...u16(value >>> 16), ...u16(value & 0xffff)];
const u16le = (value: number) => [value & 0xff, value >> 8];
const u24le = (value: number) => [value & 0xff, (value >> 8) & 0xff, value >> 16];

const png = (width: number, height: number) =>
  bytes([0x89], 'PNG\r\n', [0x1a, 0x0a], u32(13), 'IHDR', u32(width), u32(height), [8, 6, 0, 0, 0]);

/** A segment: its marker, its length (which counts itself) and what it holds. */
const segment = (marker: number, payload: readonly number[]) => [
  0xff,
  marker,
  ...u16(payload.length + 2),
  ...payload,
];
const frame = (width: number, height: number) => [8, ...u16(height), ...u16(width), 3, 1, 0x22, 0];
const jpeg = (...segments: (readonly number[])[]) => bytes([0xff, 0xd8], ...segments);

const riff = (chunk: string, payload: readonly number[]) =>
  bytes('RIFF', [0, 0, 0, 0], 'WEBP', chunk, [0, 0, 0, 0], payload);

describe('readImageHeader', () => {
  it('reads a PNG’s size from its header', () => {
    expect(readImageHeader(png(3840, 2160))).toEqual({
      extension: 'png',
      width: 3840,
      height: 2160,
    });
  });

  it('reads a JPEG’s size from its frame, baseline or progressive', () => {
    for (const marker of [0xc0, 0xc1, 0xc2]) {
      expect(readImageHeader(jpeg(segment(marker, frame(1920, 1080))))).toEqual({
        extension: 'jpg',
        width: 1920,
        height: 1080,
      });
    }
  });

  it('skips what comes before a JPEG’s frame, a thumbnail’s own frame included', () => {
    const thumbnail = [...jpeg(segment(0xc0, frame(160, 90)))];
    const photo = jpeg(
      segment(0xe1, thumbnail),
      segment(0xdb, [0, 1, 2]),
      segment(0xc4, [0, 1]), // tables, though 0xc4 lies among the frame markers
      [0xff, 0xff], // fill bytes before a marker
      segment(0xc0, frame(4032, 3024)),
    );
    expect(readImageHeader(photo)).toEqual({ extension: 'jpg', width: 4032, height: 3024 });
  });

  it('refuses a JPEG with a marker that could hide its frame', () => {
    // Decoders take these markers for bare and read the frame right behind one. Were
    // that frame's first bytes taken for a length, they would lead to the small one.
    const huge = segment(0xc0, frame(60_000, 60_000));
    const between = new Array<number>(0xffc0 - huge.length).fill(0);
    for (const marker of [0x00, 0x01, 0xd0, 0xd7]) {
      const file = jpeg([0xff, marker], huge, between, segment(0xc0, frame(640, 480)));
      expect(readImageHeader(file)).toBeUndefined();
    }
  });

  it('reads a WebP’s size, lossy, lossless or extended', () => {
    const lossy = riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(1280), ...u16le(720)]);
    // The two bits above each 14-bit side of a lossy frame are its scaling.
    const scaled = riff('VP8 ', [
      0,
      0,
      0,
      0x9d,
      0x01,
      0x2a,
      ...u16le(1280 | 0x4000),
      ...u16le(720),
    ]);
    const packed = (1280 - 1) | ((720 - 1) << 14);
    const lossless = riff('VP8L', [
      0x2f,
      ...u16le(packed & 0xffff),
      ...u16le(packed >>> 16),
      ...new Array<number>(8).fill(0),
    ]);
    const extended = riff('VP8X', [0, 0, 0, 0, ...u24le(1280 - 1), ...u24le(720 - 1)]);
    for (const webp of [lossy, scaled, lossless, extended]) {
      expect(readImageHeader(webp)).toEqual({ extension: 'webp', width: 1280, height: 720 });
    }
  });

  it('knows an image by its contents alone, and refuses anything else', () => {
    for (const other of [
      bytes(),
      bytes('GIF89a', [0, 1, 0, 1, 0, 0, 0]),
      bytes('BM', new Array<number>(40).fill(0)),
      bytes('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'),
      bytes('RIFF', [0, 0, 0, 0], 'WAVEfmt ', new Array<number>(24).fill(0)),
      riff('ALPH', new Array<number>(16).fill(0)),
    ]) {
      expect(readImageHeader(other)).toBeUndefined();
    }
  });

  it('refuses a header that ends early, or says there is no picture', () => {
    const whole = [
      png(640, 480),
      jpeg(segment(0xe0, [1, 2, 3]), segment(0xc0, frame(640, 480))),
      riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(640), ...u16le(480)]),
      riff('VP8X', [0, 0, 0, 0, ...u24le(639), ...u24le(479)]),
    ];
    for (const image of whole) {
      const header = readImageHeader(image);
      expect(header).toMatchObject({ width: 640, height: 480 });
      // Cut anywhere, it never gives another size and never throws.
      for (let length = 0; length < image.length; length += 1) {
        const cut = readImageHeader(image.subarray(0, length));
        expect(cut === undefined || (cut.width === 640 && cut.height === 480)).toBe(true);
      }
    }
    expect(readImageHeader(png(0, 480))).toBeUndefined();
    expect(readImageHeader(jpeg(segment(0xc0, frame(640, 0))))).toBeUndefined();
    // Its picture starts before any frame says how large it is.
    expect(
      readImageHeader(jpeg(segment(0xda, [1, 2]), segment(0xc0, frame(640, 480)))),
    ).toBeUndefined();
    // A segment too short to hold even its own length would never move on.
    expect(
      readImageHeader(jpeg([0xff, 0xe0, 0, 0], segment(0xc0, frame(640, 480)))),
    ).toBeUndefined();
  });
});
