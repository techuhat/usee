import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ProjectMedia } from './project-media';

const root = path.resolve('fixture', 'Recording.screenproj');
const recording = { id: 'session-1-recording', relativePath: 'media/originals/s/recording.mp4' };

describe('ProjectMedia', () => {
  it('serves the open project’s assets under a per-open token', () => {
    const media = new ProjectMedia();
    media.publish(root, [recording]);
    const url = media.urlFor(recording.id);
    expect(url).toMatch(/^app:\/\/media\/[0-9a-f]{32}\/session-1-recording$/);
    expect(media.resolve(url ?? '')).toEqual({
      filePath: path.join(root, 'media', 'originals', 's', 'recording.mp4'),
      contentType: 'video/mp4',
    });

    media.publish(root, [recording]);
    expect(media.resolve(url ?? '')).toBeUndefined(); // the earlier open's URL is dead
    expect(media.resolve(media.urlFor(recording.id) ?? '')).toBeDefined();
  });

  it('serves an image the open project gained, and keeps the URLs it gave out', () => {
    const media = new ProjectMedia();
    media.publish(root, [recording]);
    const url = media.urlFor(recording.id);

    const image = { id: 'image-1', relativePath: 'media/originals/images/1.webp' };
    media.update(root, [recording, image]);
    expect(media.urlFor(recording.id)).toBe(url);
    expect(media.resolve(media.urlFor(image.id) ?? '')).toEqual({
      filePath: path.join(root, 'media', 'originals', 'images', '1.webp'),
      contentType: 'image/webp',
    });
  });

  it('resolves nothing else', () => {
    const media = new ProjectMedia();
    media.publish(root, [
      recording,
      { id: 'notes', relativePath: 'media/originals/s/notes.txt' },
      { id: 'escape', relativePath: '../outside.mp4' },
    ]);
    const url = media.urlFor(recording.id) ?? '';
    const token = url.split('/')[3] ?? '';

    expect(media.urlFor('notes')).toBeUndefined();
    expect(media.urlFor('escape')).toBeUndefined();
    for (const candidate of [
      `app://media/${token}/unknown`,
      `app://media/${token}/session-1-recording/extra`,
      `app://media/${'0'.repeat(32)}/session-1-recording`,
      `app://renderer/${token}/session-1-recording`,
      `https://media/${token}/session-1-recording`,
      'not a url',
    ]) {
      expect(media.resolve(candidate)).toBeUndefined();
    }

    media.clear();
    expect(media.resolve(url)).toBeUndefined();
    expect(media.urlFor(recording.id)).toBeUndefined();
  });

  it('keeps managed media available to an export lease after the project closes', () => {
    const media = new ProjectMedia();
    const assetPath = path.join(root, 'media', 'originals', 's', 'recording.mp4');
    const lease = media.leaseAssets({ [recording.id]: assetPath });
    const url = lease.urlFor(recording.id);

    media.clear();
    expect(media.resolve(url ?? '')).toEqual({ filePath: assetPath, contentType: 'video/mp4' });

    lease.release();
    expect(media.resolve(url ?? '')).toBeUndefined();
  });

  it('resolveSafe refuses symbolic links on files, parent directories, and leased paths', async () => {
    const temp = await realpath(await mkdtemp(path.join(tmpdir(), 'project-media-')));
    try {
      const bundle = path.join(temp, 'Recording.screenproj');
      const outside = path.join(temp, 'outside');
      const mediaDir = path.join(bundle, 'media', 'originals', 's');
      await mkdir(mediaDir, { recursive: true });
      await mkdir(outside, { recursive: true });
      const secret = path.join(outside, 'secret.mp4');
      await writeFile(secret, 'outside bytes');
      const realVideo = path.join(mediaDir, 'real.mp4');
      await writeFile(realVideo, 'inside bytes');
      const linkFile = path.join(mediaDir, 'link.mp4');
      await symlink(secret, linkFile);
      await symlink(outside, path.join(bundle, 'media', 'originals', 'escape'));

      const media = new ProjectMedia();
      media.publish(bundle, [
        { id: 'real', relativePath: 'media/originals/s/real.mp4' },
        { id: 'link', relativePath: 'media/originals/s/link.mp4' },
        { id: 'dirlink', relativePath: 'media/originals/escape/secret.mp4' },
      ]);
      await expect(media.resolveSafe(media.urlFor('real') ?? '')).resolves.toEqual({
        filePath: realVideo,
        contentType: 'video/mp4',
      });
      await expect(media.resolveSafe(media.urlFor('link') ?? '')).resolves.toBeUndefined();
      await expect(media.resolveSafe(media.urlFor('dirlink') ?? '')).resolves.toBeUndefined();

      const lease = media.leaseAssets(
        {
          real: realVideo,
          link: linkFile,
          dirlink: path.join(bundle, 'media', 'originals', 'escape', 'secret.mp4'),
        },
        bundle,
      );
      await expect(media.resolveSafe(lease.urlFor('real') ?? '')).resolves.toEqual({
        filePath: realVideo,
        contentType: 'video/mp4',
      });
      await expect(media.resolveSafe(lease.urlFor('link') ?? '')).resolves.toBeUndefined();
      await expect(media.resolveSafe(lease.urlFor('dirlink') ?? '')).resolves.toBeUndefined();
      lease.release();
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
});
