import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadBackgroundImage, reducedSize } from './background-image';

afterEach(() => vi.unstubAllGlobals());

describe('an image background', () => {
  it('keeps a picture up to twice the pixels the largest output needs', () => {
    expect(reducedSize({ width: 1920, height: 1080 })).toBeUndefined();
    expect(reducedSize({ width: 3840, height: 2160 })).toBeUndefined();
    expect(reducedSize({ width: 4032, height: 3024 })).toBeUndefined(); // a phone's photo
    expect(reducedSize({ width: 16_384, height: 1_000 })).toBeUndefined(); // long, but low
  });

  it('reduces a much larger one to what still covers 3840 × 2160', () => {
    expect(reducedSize({ width: 7680, height: 4320 })).toEqual({ width: 3840, height: 2160 });
    expect(reducedSize({ width: 6000, height: 4000 })).toEqual({ width: 3840, height: 2560 });
    expect(reducedSize({ width: 6000, height: 8000 })).toEqual({ width: 3840, height: 5120 });
    expect(reducedSize({ width: 12_000, height: 4000 })).toEqual({ width: 6480, height: 2160 });
  });

  it('decodes the file it is served, and fails when it is not served one', async () => {
    const bitmap = { width: 1920, height: 1080 };
    const decode = vi.fn(() => Promise.resolve(bitmap));
    vi.stubGlobal('createImageBitmap', decode);
    const fetched = vi.fn(() => Promise.resolve(new Response('picture')));
    vi.stubGlobal('fetch', fetched);
    await expect(loadBackgroundImage('app://media/token/image-1')).resolves.toBe(bitmap);
    expect(fetched).toHaveBeenCalledWith('app://media/token/image-1');

    decode.mockClear();
    fetched.mockResolvedValueOnce(new Response('Not found', { status: 404 }));
    await expect(loadBackgroundImage('app://media/token/image-2')).rejects.toThrow();
    expect(decode).not.toHaveBeenCalled();
  });
});
