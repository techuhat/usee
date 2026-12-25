import type * as nodeFiles from 'node:fs/promises';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { shareFile } from './file-operations';

const disk = vi.hoisted(() => ({ hasLinks: true }));
vi.mock('node:fs/promises', async (original) => {
  const files = await original<typeof nodeFiles>();
  return {
    ...files,
    // As on an exFAT disk, where Windows does not know the call.
    link: (from: string, to: string) =>
      disk.hasLinks
        ? files.link(from, to)
        : Promise.reject(Object.assign(new Error('EISDIR'), { code: 'EISDIR' })),
  };
});

let folder = '';

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'file-operations-'));
});

afterEach(async () => {
  disk.hasLinks = true;
  await rm(folder, { recursive: true, force: true });
});

describe.each([
  { hasLinks: true, links: 2 },
  { hasLinks: false, links: 1 },
])('sharing a file, on a disk with links: $hasLinks', ({ hasLinks, links }) => {
  it('puts it in a second place whole, and keeps what is there', async () => {
    disk.hasLinks = hasLinks;
    const source = path.join(folder, 'recording.mp4');
    const target = path.join(folder, 'media', 'originals', 'recording.mp4');
    await writeFile(source, 'the recording');
    await shareFile(source, target);
    await expect(readFile(target, 'utf8')).resolves.toBe('the recording');
    expect((await stat(target)).nlink).toBe(links);

    await writeFile(path.join(folder, 'other.mp4'), 'another one');
    await shareFile(path.join(folder, 'other.mp4'), target);
    await expect(readFile(target, 'utf8')).resolves.toBe('the recording');
    await expect(readdir(path.dirname(target))).resolves.toEqual(['recording.mp4']);
  });

  it('leaves nothing behind when it cannot', async () => {
    disk.hasLinks = hasLinks;
    const target = path.join(folder, 'media', 'recording.mp4');
    await expect(shareFile(path.join(folder, 'gone.mp4'), target)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(readdir(path.dirname(target))).resolves.toEqual([]);
  });
});
