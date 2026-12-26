import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  asCorrelationId,
  asAssetId,
  asEffectId,
  asProjectId,
  asRecordingSessionId,
  asTimestampUs,
  asDurationUs,
} from '@usee/contracts';
import type { Project } from '@usee/domain';
import {
  createRecordingProject,
  decodeManifest,
  encodeManifest,
  pictureChangesPath,
  waveformPath,
  type ProjectManifest,
} from '@usee/project-format';

import { createProjectRepository, persistMigration } from './project-repository';

let projectsRoot = '';

beforeEach(async () => {
  // Canonical, as the repository resolves every path: the temporary folder may be named
  // by an 8.3 short name, as on GitHub's Windows runner (C:\Users\RUNNER~1\...).
  projectsRoot = await realpath(await mkdtemp(path.join(tmpdir(), 'project-repository-')));
});

afterEach(async () => {
  await rm(projectsRoot, { recursive: true, force: true });
});

function manifestFor(title: string, hasPointer = false, sessionId = 'session-1'): ProjectManifest {
  return createRecordingProject({
    projectId: asProjectId('project-1'),
    title,
    createdAtUs: 1_792_000_000_000_000,
    sessionId: asRecordingSessionId(sessionId),
    source: { kind: 'display', displayId: 'display-0a1b2c3d' },
    video: { width: 1920, height: 1080 },
    frameRate: { numerator: 60, denominator: 1 },
    audio: null,
    media: { kind: 'merged', durationUs: 8_000_000, hasAudio: true },
    hasPointer,
    metadata: { encoderName: 'GPU H.264' },
  });
}

async function writeBundle(name: string, manifest: ProjectManifest | string): Promise<string> {
  const projectPath = path.join(projectsRoot, `${name}.screenproj`);
  await mkdir(projectPath, { recursive: true });
  const encoded = typeof manifest === 'string' ? manifest : encodeManifest(manifest);
  const text = typeof encoded === 'string' ? encoded : encoded.ok ? encoded.value : '';
  await writeFile(path.join(projectPath, 'manifest.json'), text);
  return projectPath;
}

/** A PNG as far as its header goes, which is all that tells what it is. */
function pngBytes(width: number, height: number): Buffer {
  const header = Buffer.alloc(33);
  header.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'latin1');
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
}

/** A recording on disk: its project, its media and what was read from them. */
async function writeRecording(title: string, sessionId: string) {
  const manifest = manifestFor(title, true, sessionId);
  const projectPath = await writeBundle(title, manifest);
  const [video] = manifest.project.assets;
  if (video === undefined) throw new Error('Fixture has no video asset.');
  const files = new Map(
    [
      ...manifest.project.assets.map((asset) => asset.relativePath),
      waveformPath(video.id),
      pictureChangesPath(video.id),
    ].map((file) => [file, `${title}: ${file}`]),
  );
  for (const [file, contents] of files) {
    await mkdir(path.dirname(path.join(projectPath, file)), { recursive: true });
    await writeFile(path.join(projectPath, file), contents);
  }
  return { projectPath, manifest, files, video };
}

/** Nothing here reaches Windows' own Recycle Bin: a test that recycles brings one of its own. */
const repository = (
  moveToRecycleBin: (folder: string) => Promise<void> = () =>
    Promise.reject(new Error('This test recycles nothing.')),
) =>
  createProjectRepository({
    projectsRoot,
    createCorrelationId: () => asCorrelationId('corr'),
    moveToRecycleBin,
  });

/** The project with its only clip cut to its first two seconds. */
function trimmed(project: Project): Project {
  const [track] = project.timeline.tracks;
  const [clip] = track?.clips ?? [];
  if (track === undefined || clip === undefined) throw new Error('fixture has no clip');
  return {
    ...project,
    title: 'Edited',
    timeline: {
      ...project.timeline,
      tracks: [
        {
          ...track,
          clips: [{ ...clip, sourceRange: { ...clip.sourceRange, durationUs: asDurationUs(2e6) } }],
        },
      ],
    },
  };
}

describe('project repository', () => {
  it('opens a current project as it is', async () => {
    const manifest = manifestFor('Recording');
    const projectPath = await writeBundle('Recording', manifest);
    await expect(repository().open(projectPath)).resolves.toEqual({
      ok: true,
      value: { project: manifest.project, migratedFrom: null },
    });
  });

  it('resolves only existing managed media files for a project ID', async () => {
    const manifest = manifestFor('Recording');
    const projectPath = await writeBundle('Recording', manifest);
    const video = manifest.project.assets.find((asset) => asset.kind === 'video');
    if (video === undefined) throw new Error('Fixture has no video asset.');
    const mediaPath = path.join(projectPath, ...video.relativePath.split('/'));
    await mkdir(path.dirname(mediaPath), { recursive: true });
    await writeFile(mediaPath, 'synthetic video bytes');

    const resolved = await repository().resolveMediaAssets(manifest.project.id, [video.id]);
    expect(resolved).toEqual({ ok: true, value: { [video.id]: mediaPath } });
    await expect(
      repository().resolveMediaAssets(manifest.project.id, [asAssetId('missing-asset')]),
    ).resolves.toMatchObject({ ok: false, error: { code: 'project.asset-not-found' } });
  });

  it('saves atomically, keeps the previous manifest as the checkpoint and its metadata', async () => {
    const manifest = manifestFor('Recording');
    const projectPath = await writeBundle('Recording', manifest);
    const before = await readFile(path.join(projectPath, 'manifest.json'), 'utf8');

    const edited = trimmed(manifest.project);
    await expect(repository().save(projectPath, edited)).resolves.toEqual({
      ok: true,
      value: undefined,
    });

    const saved = decodeManifest(await readFile(path.join(projectPath, 'manifest.json'), 'utf8'));
    expect(saved).toEqual({ ok: true, value: { ...manifest, project: edited } });
    await expect(
      readFile(path.join(projectPath, 'recovery', 'checkpoints', 'manifest.json'), 'utf8'),
    ).resolves.toBe(before);
    await expect(repository().open(projectPath)).resolves.toMatchObject({
      ok: true,
      value: { project: { title: 'Edited' } },
    });
  });

  it('never writes a manifest it could not open again', async () => {
    const manifest = manifestFor('Recording');
    const projectPath = await writeBundle('Recording', manifest);
    const before = await readFile(path.join(projectPath, 'manifest.json'), 'utf8');
    const [track] = manifest.project.timeline.tracks;
    const [clip] = track?.clips ?? [];
    if (track === undefined || clip === undefined) return;
    const withEffect: Project = {
      ...manifest.project,
      timeline: {
        ...manifest.project.timeline,
        tracks: [
          {
            ...track,
            clips: [
              {
                ...clip,
                effects: [
                  {
                    id: asEffectId('effect-1'),
                    kind: 'zoom',
                    range: { startUs: asTimestampUs(0), durationUs: asDurationUs(1_000_000) },
                    enabled: true,
                    // The manifest schema caps zoom at 8x.
                    poses: [
                      {
                        timestampUs: asTimestampUs(0),
                        value: { anchor: { x: 0.5, y: 0.5 }, scale: 20 },
                        easing: 'linear',
                      },
                    ],
                    easeInUs: 0,
                    easeOutUs: 0,
                    easing: 'linear',
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    await expect(repository().save(projectPath, withEffect)).resolves.toMatchObject({
      ok: false,
      error: { code: 'project.invalid' },
    });
    await expect(readFile(path.join(projectPath, 'manifest.json'), 'utf8')).resolves.toBe(before);
  });

  it('refuses a project from a newer build, a damaged one and a missing one', async () => {
    const text = JSON.stringify({ ...manifestFor('New'), manifestVersion: 13 });
    const newer = await writeBundle('Newer', text);
    const damaged = await writeBundle('Damaged', '{"manifestVersion": 1, "proj');

    await expect(repository().open(newer)).resolves.toMatchObject({
      ok: false,
      error: { category: 'project', code: 'project.version-newer' },
    });
    await expect(repository().open(damaged)).resolves.toMatchObject({
      ok: false,
      error: { code: 'project.manifest-invalid' },
    });
    await expect(
      repository().open(path.join(projectsRoot, 'Missing.screenproj')),
    ).resolves.toMatchObject({ ok: false, error: { code: 'project.not-found' } });
  });

  it('opens only bundles directly inside the projects folder', async () => {
    const projectPath = await writeBundle('Recording', manifestFor('Recording'));
    const nested = path.join(projectsRoot, 'folder', 'Nested.screenproj');
    await mkdir(nested, { recursive: true });
    await writeFile(
      path.join(nested, 'manifest.json'),
      await readFile(path.join(projectPath, 'manifest.json')),
    );
    const plainFolder = path.join(projectsRoot, 'Plain');
    await mkdir(plainFolder);

    for (const candidate of [nested, plainFolder, projectsRoot, 'Recording.screenproj']) {
      await expect(repository().open(candidate)).resolves.toMatchObject({
        ok: false,
        error: { code: 'project.outside-projects-folder' },
      });
    }
    await expect(
      repository().save(nested, manifestFor('Recording').project),
    ).resolves.toMatchObject({ ok: false, error: { code: 'project.outside-projects-folder' } });
    await expect(repository().open(`${projectPath}${path.sep}`)).resolves.toMatchObject({
      ok: true,
    });
  });

  it('migrates a version 1 project on open, keeping the original as a backup', async () => {
    const current = manifestFor('Recording');
    const { cursor: _cursor, ...v1Settings } = current.project.settings;
    const v1 = JSON.stringify({
      ...current,
      manifestVersion: 1,
      project: { ...current.project, settings: v1Settings },
    });
    const projectPath = await writeBundle('Recording', v1);

    const opened = await repository().open(projectPath);
    expect(opened).toMatchObject({ ok: true, value: { migratedFrom: 1 } });
    await expect(
      readFile(path.join(projectPath, 'recovery', 'checkpoints', 'manifest-v1.json'), 'utf8'),
    ).resolves.toBe(v1);
    const onDisk = decodeManifest(await readFile(path.join(projectPath, 'manifest.json'), 'utf8'));
    // It keeps the background of its time; only new projects start with today's.
    const { settings } = current.project;
    const canvas = { ...settings.canvas, background: { kind: 'solid', color: '#0b1020' } };
    expect(onDisk).toEqual({
      ok: true,
      value: { ...current, project: { ...current.project, settings: { ...settings, canvas } } },
    });
    // Opening again finds a current manifest: nothing more to migrate.
    await expect(repository().open(projectPath)).resolves.toMatchObject({
      ok: true,
      value: { migratedFrom: null },
    });
  });

  it('keeps the pre-migration manifest before writing the migrated one', async () => {
    const manifest = manifestFor('Recording');
    const projectPath = await writeBundle('Recording', '{"manifestVersion": 0, "old": true}');
    await persistMigration(projectPath, '{"manifestVersion": 0, "old": true}', manifest, 0);

    await expect(
      readFile(path.join(projectPath, 'recovery', 'checkpoints', 'manifest-v0.json'), 'utf8'),
    ).resolves.toBe('{"manifestVersion": 0, "old": true}');
    expect(decodeManifest(await readFile(path.join(projectPath, 'manifest.json'), 'utf8'))).toEqual(
      { ok: true, value: manifest },
    );
  });

  it('lists bundles newest first and skips folders without a manifest', async () => {
    const older = await writeBundle('Older', manifestFor('Older recording'));
    await writeBundle('Newer', manifestFor('Newer recording'));
    await writeBundle('Unreadable', 'not json');
    await mkdir(path.join(projectsRoot, 'Importing.screenproj'));
    await mkdir(path.join(projectsRoot, 'Not a bundle'));
    const past = new Date('2026-01-01T00:00:00Z');
    await utimes(path.join(older, 'manifest.json'), past, past);

    const listed = await repository().list();
    expect(listed.ok && listed.value.map((project) => project.title)).toEqual([
      expect.stringMatching(/^(Newer recording|Unreadable)$/),
      expect.stringMatching(/^(Newer recording|Unreadable)$/),
      'Older recording',
    ]);
    expect(listed.ok && listed.value.at(-1)).toEqual({
      projectPath: older,
      title: 'Older recording',
      modifiedAt: past.toISOString(),
    });
  });

  it('keeps a project’s thumbnail, lists it inline, and refuses what is not a small JPEG', async () => {
    const projectPath = await writeBundle('Pictured', manifestFor('Pictured recording'));
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    expect((await repository().writeThumbnail(projectPath, jpeg)).ok).toBe(true);
    const listed = await repository().list();
    expect(listed.ok && listed.value[0]?.thumbnail).toBe(
      `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`,
    );
    // A PNG, or a JPEG too large for a list, is not a thumbnail.
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
    expect((await repository().writeThumbnail(projectPath, png)).ok).toBe(false);
    const large = new Uint8Array(200_000);
    large.set([0xff, 0xd8, 0xff]);
    expect((await repository().writeThumbnail(projectPath, large)).ok).toBe(false);
    // Only bundles inside the projects folder.
    const outside = path.join(path.dirname(projectsRoot), 'Elsewhere.screenproj');
    expect((await repository().writeThumbnail(outside, jpeg)).ok).toBe(false);
  });

  it('copies a picture into the project, once, whatever its file is called', async () => {
    const manifest = manifestFor('Recording');
    const projectPath = await writeBundle('Recording', manifest);
    const picked = path.join(projectsRoot, 'Holiday — beach.jpg');
    await writeFile(picked, pngBytes(1920, 1080)); // its bytes say PNG, whatever its name says

    const added = await repository().importImage(projectPath, picked);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const name = createHash('sha256').update(pngBytes(1920, 1080)).digest('hex').slice(0, 32);
    expect(added.value).toEqual({
      id: `image-${name}`,
      kind: 'image',
      createdAtUs: expect.any(Number) as number,
      relativePath: `media/originals/images/${name}.png`,
    });
    const images = path.join(projectPath, 'media', 'originals', 'images');
    await expect(readFile(path.join(images, `${name}.png`))).resolves.toEqual(pngBytes(1920, 1080));

    // The same picture under another name is the same asset, and the project keeps its own copy.
    const again = path.join(projectsRoot, 'copy.png');
    await writeFile(again, pngBytes(1920, 1080));
    await rm(picked);
    await expect(repository().importImage(projectPath, again)).resolves.toMatchObject({
      ok: true,
      value: { id: added.value.id, relativePath: added.value.relativePath },
    });
    await expect(readdir(images)).resolves.toEqual([`${name}.png`]);

    // Saved with the project, it can be served and exported like its media.
    const { project } = manifest;
    const withImage: Project = { ...project, assets: [...project.assets, added.value] };
    await expect(repository().save(projectPath, withImage)).resolves.toMatchObject({ ok: true });
    await expect(repository().resolveMediaAssets(project.id, [added.value.id])).resolves.toEqual({
      ok: true,
      value: { [added.value.id]: path.join(images, `${name}.png`) },
    });
  });

  it('refuses a file that is no picture, or a picture too large to show', async () => {
    const projectPath = await writeBundle('Recording', manifestFor('Recording'));
    const picked = path.join(projectsRoot, 'picked.png');
    const importing = async (contents: string | Uint8Array) => {
      await writeFile(picked, contents);
      return repository().importImage(projectPath, picked);
    };
    const failed = (code: string) => ({ ok: false, error: { category: 'project', code } });

    await expect(importing('not a picture')).resolves.toMatchObject(
      failed('project.image-unsupported'),
    );
    await expect(importing('')).resolves.toMatchObject(failed('project.image-unsupported'));
    // A few bytes that would unpack into gigabytes, by either limit.
    await expect(importing(pngBytes(8_193, 8_192))).resolves.toMatchObject(
      failed('project.image-too-large'),
    );
    await expect(importing(pngBytes(16_385, 10))).resolves.toMatchObject(
      failed('project.image-too-large'),
    );
    await expect(importing(Buffer.alloc(50 * 1024 * 1024 + 1))).resolves.toMatchObject(
      failed('project.image-too-large'),
    );
    await expect(
      repository().importImage(projectPath, path.join(projectsRoot, 'gone.png')),
    ).resolves.toMatchObject(failed('project.image-unreadable'));
    await expect(repository().importImage(projectPath, projectsRoot)).resolves.toMatchObject(
      failed('project.image-unreadable'),
    );
    // Nothing was copied, and nothing goes into a folder that is not a project.
    await expect(readdir(projectPath)).resolves.toEqual(['manifest.json']);
    await expect(importing(pngBytes(8_192, 8_192))).resolves.toMatchObject({ ok: true });
    await expect(repository().importImage(projectsRoot, picked)).resolves.toMatchObject(
      failed('project.outside-projects-folder'),
    );
  });

  it('brings another recording’s media into a project, without a second copy of them', async () => {
    const first = await writeRecording('First', 'session-1');
    const second = await writeRecording('Second', 'session-2');
    const manifests = () =>
      Promise.all(
        [first, second].map(({ projectPath }) =>
          readFile(path.join(projectPath, 'manifest.json'), 'utf8'),
        ),
      );
    const before = await manifests();
    const joining = () => repository().importRecordings(first.projectPath, second.projectPath);

    await expect(joining()).resolves.toEqual({ ok: true, value: second.manifest.project });
    await expect(joining()).resolves.toMatchObject({ ok: true }); // all of it is there already
    await expect(manifests()).resolves.toEqual(before);
    const video = path.join(first.projectPath, second.video.relativePath);
    expect((await stat(video)).nlink).toBe(2);

    // The other recording may go: its media are this project's own now.
    await rm(second.projectPath, { recursive: true });
    for (const [file, contents] of [...first.files, ...second.files]) {
      await expect(readFile(path.join(first.projectPath, file), 'utf8')).resolves.toBe(contents);
    }
  });

  it('brings a recording an older usee made, and leaves its files as they are', async () => {
    const first = await writeRecording('First', 'session-1');
    const second = await writeRecording('Second', 'session-2');
    const old = JSON.stringify({ ...second.manifest, manifestVersion: 11 });
    await writeFile(path.join(second.projectPath, 'manifest.json'), old);
    // Not every recording has a waveform, or has had its picture read.
    await rm(path.join(second.projectPath, 'derived'), { recursive: true });

    await expect(
      repository().importRecordings(first.projectPath, second.projectPath),
    ).resolves.toEqual({ ok: true, value: second.manifest.project });
    await expect(readFile(path.join(second.projectPath, 'manifest.json'), 'utf8')).resolves.toBe(
      old,
    );
    await expect(readdir(second.projectPath)).resolves.not.toContain('recovery');
  });

  it('refuses a recording it cannot bring whole, and replaces nothing', async () => {
    const first = await writeRecording('First', 'session-1');
    const second = await writeRecording('Second', 'session-2');
    const joining = (other = second.projectPath) =>
      repository().importRecordings(first.projectPath, other);
    const failed = (code: string) => ({ ok: false, error: { category: 'project', code } });
    const rewrite = (project: Project) =>
      writeFile(
        path.join(second.projectPath, 'manifest.json'),
        JSON.stringify({ ...second.manifest, project }),
      );
    const { project } = second.manifest;

    await expect(joining(projectsRoot)).resolves.toMatchObject(
      failed('project.outside-projects-folder'),
    );
    await expect(joining(path.join(projectsRoot, 'Gone.screenproj'))).resolves.toMatchObject(
      failed('project.not-found'),
    );
    await rewrite({ ...project, timeline: { ...project.timeline, tracks: [] } });
    await expect(joining()).resolves.toMatchObject(failed('project.nothing-to-add'));

    // Whatever a project file calls its media, a file of this project is never replaced.
    const own = await readFile(path.join(first.projectPath, 'manifest.json'), 'utf8');
    await rewrite({
      ...project,
      title: 'Not its media',
      assets: project.assets.map((asset) => ({ ...asset, relativePath: 'manifest.json' })),
    });
    await expect(joining()).resolves.toMatchObject(failed('project.manifest-invalid'));
    await expect(readFile(path.join(first.projectPath, 'manifest.json'), 'utf8')).resolves.toBe(
      own,
    );

    // Non-media paths inside the other bundle are also refused.
    await mkdir(path.join(second.projectPath, 'recovery'), { recursive: true });
    await writeFile(path.join(second.projectPath, 'recovery', 'notes.mp4'), 'not media');
    await rewrite({
      ...project,
      assets: project.assets.map((asset) =>
        asset.kind === 'video' ? { ...asset, relativePath: 'recovery/notes.mp4' } : asset,
      ),
    });
    await expect(joining()).resolves.toMatchObject(failed('project.manifest-invalid'));

    // A symlinked target directory inside the open project is refused before linking.
    await rewrite(project);
    const elsewhere = await realpath(await mkdtemp(path.join(tmpdir(), 'project-target-escape-')));
    const targetMediaDir = path.join(first.projectPath, 'media', 'originals', 'session-2');
    try {
      await mkdir(path.dirname(targetMediaDir), { recursive: true });
      await symlink(elsewhere, targetMediaDir, 'junction');
      await expect(joining()).resolves.toMatchObject(failed('project.invalid'));
      await expect(readdir(elsewhere)).resolves.toEqual([]);
    } finally {
      await rm(targetMediaDir, { force: true });
      await rm(elsewhere, { recursive: true, force: true });
    }

    await rm(path.join(second.projectPath, second.video.relativePath));
    await expect(joining()).resolves.toMatchObject(failed('project.asset-not-found'));
  });

  it('reads a valid waveform and treats a missing or damaged one as none', async () => {
    const projectPath = await writeBundle('Recording', manifestFor('Recording'));
    const waveforms = path.join(projectPath, 'derived', 'waveforms');
    await mkdir(waveforms, { recursive: true });
    await writeFile(
      path.join(waveforms, 'good.json'),
      JSON.stringify({
        format: 'usee.waveform',
        version: 1,
        producer: 'recorder-host 0.2.0',
        algorithm: 'peak-abs-u8',
        inputSha256: 'a'.repeat(64),
        sampleRateHz: 48_000,
        peaksPerSecond: 100,
        peakCount: 3,
        generatedAt: '2026-10-17T12:00:00.000Z',
        peaks: Buffer.from([0, 128, 255]).toString('base64'),
      }),
    );
    await writeFile(path.join(waveforms, 'damaged.json'), '{"format": "usee.wave');

    await expect(repository().readWaveform(projectPath, 'good')).resolves.toEqual({
      ok: true,
      value: { peaksPerSecond: 100, peaks: 'AID/' },
    });
    for (const assetId of ['damaged', 'missing', '../manifest']) {
      await expect(repository().readWaveform(projectPath, assetId)).resolves.toEqual({
        ok: true,
        value: null,
      });
    }
  });

  it('reads a pointer stream into columns, and treats a missing one as none', async () => {
    const manifest = manifestFor('Recording', true);
    const projectPath = await writeBundle('Recording', manifest);
    const interactions = path.join(projectPath, 'metadata', 'interactions');
    await mkdir(interactions, { recursive: true });
    await writeFile(
      path.join(interactions, 'session-1.pointer.ndjson'),
      [
        '{"format":"usee.pointer","version":1,"sessionId":"session-1","coordinateSpace":"capture","display":{"width":1920,"height":1080,"dpiScale":1.25}}',
        '{"t":0,"type":"shape","shape":"text"}',
        '{"t":1000,"type":"move","x":0.25000,"y":0.50000}',
        '{"t":2000,"type":"down","button":"left","x":0.25000,"y":0.50000}',
        '{"t":3000,"type":"move","x":0.75000,"y":0.12500}',
        '',
      ].join('\n'),
    );

    const read = await repository().readPointerTrack(
      projectPath,
      'metadata/interactions/session-1.pointer.ndjson',
    );
    expect(read.ok).toBe(true);
    if (!read.ok || read.value === null) return;
    const track = read.value;
    expect(track.display).toEqual({ width: 1920, height: 1080, dpiScale: 1.25 });
    // Copied out of Node's pooled buffer first, so the typed array starts aligned.
    const times = new Float64Array(new Uint8Array(Buffer.from(track.moveTimes, 'base64')).buffer);
    expect([...times]).toEqual([1000, 3000]);
    const xs = new Float32Array(new Uint8Array(Buffer.from(track.moveXs, 'base64')).buffer);
    expect([...xs]).toEqual([0.25, 0.75]);
    expect(track.clicks).toEqual([{ timeUs: 2000, x: 0.25, y: 0.5, button: 'left' }]);
    expect(track.shapes).toEqual([{ timeUs: 0, shape: 'text' }]);
    await expect(
      repository().readPointerTrackById(manifest.project.id, asAssetId('session-1-pointer')),
    ).resolves.toMatchObject({ ok: true, value: { clicks: track.clicks } });

    for (const missing of ['metadata/interactions/other.ndjson', '../outside.ndjson']) {
      await expect(repository().readPointerTrack(projectPath, missing)).resolves.toEqual({
        ok: true,
        value: null,
      });
    }

    // For analysis: the decoded stream, and the SHA-256 of the file's bytes.
    const relativePath = 'metadata/interactions/session-1.pointer.ndjson';
    const stream = await repository().readPointerStream(projectPath, relativePath);
    expect(stream.ok).toBe(true);
    if (!stream.ok || stream.value === null) return;
    const bytes = await readFile(path.join(projectPath, relativePath));
    expect(stream.value.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(stream.value.stream.events).toContainEqual({
      type: 'down',
      timeUs: 2000,
      x: 0.25,
      y: 0.5,
      button: 'left',
    });
    await expect(repository().readPointerStream(projectPath, '../outside.ndjson')).resolves.toEqual(
      { ok: true, value: null },
    );
  });

  it('lists nothing before the first recording', async () => {
    const empty = createProjectRepository({
      projectsRoot: path.join(projectsRoot, 'never-created'),
      createCorrelationId: () => asCorrelationId('corr'),
      moveToRecycleBin: () => Promise.resolve(),
    });
    await expect(empty.list()).resolves.toEqual({ ok: true, value: [] });
  });

  /** A Recycle Bin that is a folder of the test's own. */
  async function recycleBin() {
    const bin = path.join(projectsRoot, 'bin');
    await mkdir(bin);
    return {
      bin,
      move: vi.fn((folder: string) => rename(folder, path.join(bin, path.basename(folder)))),
    };
  }

  it('moves a recording to the Recycle Bin whole, and leaves the others', async () => {
    const take = await writeBundle('Take 1', manifestFor('Take 1'));
    await mkdir(path.join(take, 'media'));
    await writeFile(path.join(take, 'media', 'recording.mp4'), 'synthetic video bytes');
    const kept = await writeBundle('Take 2', manifestFor('Take 2'));
    const { bin, move } = await recycleBin();

    await expect(
      repository(move).recycle(`${take.toUpperCase()}${path.sep}`, () => false),
    ).resolves.toEqual({ ok: true, value: undefined });

    // By the folder's own path, however it was asked for.
    expect(move.mock.calls).toEqual([[take]]);
    await expect(repository().list()).resolves.toMatchObject({
      ok: true,
      value: [{ projectPath: kept }],
    });
    const recycled = path.join(bin, 'Take 1.screenproj', 'media', 'recording.mp4');
    await expect(readFile(recycled, 'utf8')).resolves.toBe('synthetic video bytes');
  });

  it('recycles a recording it cannot open, as the list shows that one too', async () => {
    const damaged = await writeBundle('Damaged', '{"manifestVersion": 1, "proj');
    const newer = await writeBundle(
      'Newer',
      JSON.stringify({ ...manifestFor('New'), manifestVersion: 13 }),
    );
    const { move } = await recycleBin();
    for (const projectPath of [damaged, newer]) {
      await expect(repository(move).recycle(projectPath, () => true)).resolves.toMatchObject({
        ok: true,
      });
    }
    await expect(repository().list()).resolves.toEqual({ ok: true, value: [] });
  });

  it('recycles nothing but a recording directly inside the projects folder', async () => {
    const text = await readFile(
      path.join(await writeBundle('Recording', manifestFor('Recording')), 'manifest.json'),
    );
    const nested = path.join(projectsRoot, 'folder', 'Nested.screenproj');
    const plain = path.join(projectsRoot, 'Plain');
    const elsewhere = await realpath(await mkdtemp(path.join(tmpdir(), 'project-elsewhere-')));
    const outside = path.join(elsewhere, 'Outside.screenproj');
    for (const folder of [nested, plain, outside]) {
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, 'manifest.json'), text);
    }
    // Named like a recording, but only a way to a folder somewhere else.
    const link = path.join(projectsRoot, 'Link.screenproj');
    await symlink(outside, link, 'junction');
    const unfinished = path.join(projectsRoot, 'Unfinished.screenproj');
    await mkdir(unfinished);
    const { move } = await recycleBin();

    try {
      for (const candidate of [
        nested,
        plain,
        outside,
        link,
        projectsRoot,
        `${projectsRoot}${path.sep}`,
        path.join(projectsRoot, 'Recording.screenproj', '..'),
        path.join(projectsRoot, 'Recording.screenproj', 'media'),
        'Recording.screenproj',
        '',
      ]) {
        await expect(repository(move).recycle(candidate, () => false)).resolves.toMatchObject({
          ok: false,
          error: { category: 'project' },
        });
      }
      // Without a manifest it is not a recording, or not one yet.
      for (const candidate of [unfinished, path.join(projectsRoot, 'Missing.screenproj')]) {
        await expect(repository(move).recycle(candidate, () => false)).resolves.toMatchObject({
          ok: false,
          error: { code: 'project.not-found' },
        });
      }
      expect(move).not.toHaveBeenCalled();
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it('leaves a recording that is in use where it is', async () => {
    const projectPath = await writeBundle('Recording', manifestFor('Recording'));
    const { move } = await recycleBin();
    const inUse = vi.fn(() => true);
    await expect(repository(move).recycle(projectPath, inUse)).resolves.toMatchObject({
      ok: false,
      error: { category: 'project', code: 'project.in-use', retryable: false },
    });
    expect(inUse.mock.calls).toEqual([['project-1']]);
    expect(move).not.toHaveBeenCalled();
  });

  it('says so when Windows does not take a recording, which stays as it was', async () => {
    const projectPath = await writeBundle('Recording', manifestFor('Recording'));
    const refused = repository(() => Promise.reject(new Error('Operation was aborted')));
    await expect(refused.recycle(projectPath, () => false)).resolves.toMatchObject({
      ok: false,
      error: { category: 'storage', code: 'storage.recycle-failed', retryable: true },
    });
    await expect(repository().open(projectPath)).resolves.toMatchObject({ ok: true });
  });

  it('refuses symbolic links for bundle roots and derived directories', async () => {
    const real = await writeBundle('Real', manifestFor('Real'));
    const siblingLink = path.join(projectsRoot, 'SiblingLink.screenproj');
    await symlink(real, siblingLink, 'junction');
    await expect(repository().open(siblingLink)).resolves.toMatchObject({
      ok: false,
      error: { code: 'project.outside-projects-folder' },
    });

    const outside = await realpath(await mkdtemp(path.join(tmpdir(), 'project-derived-escape-')));
    try {
      await symlink(outside, path.join(real, 'derived'), 'junction');
      const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
      await expect(repository().writeThumbnail(real, jpeg)).resolves.toMatchObject({
        ok: false,
        error: { code: 'project.invalid' },
      });
      await expect(readdir(outside)).resolves.toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
