import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createFfmpegExportWorker,
  probeFfmpegCapabilities,
  type VerifiedFfmpegRuntime,
} from '@usee/adapter-ffmpeg';
import type { ValidatedExportArtifact } from '@usee/application';
import {
  asAssetId,
  asClipId,
  asCorrelationId,
  asDurationUs,
  asJobId,
  asProjectId,
  asTimestampUs,
  asTrackId,
  ok,
} from '@usee/contracts';
import {
  DEFAULT_AUTO_ZOOM_SETTINGS,
  DEFAULT_CANVAS_STYLE,
  DEFAULT_CURSOR_SETTINGS,
  EXPORT_PRESETS,
  type ExportJob,
  type RenderPlan,
} from '@usee/domain';

// Runs only against a real FFmpeg build (none is checked in): the one
// USEE_FFMPEG_EXE names, or the repository's `npm run build:ffmpeg` output. It
// checks that the exact commands the export worker sends work with that
// build, which the unit tests' fake runner cannot.
const developmentBuild = path.resolve('build/ffmpeg/resources/ffmpeg/ffmpeg.exe');
const ffmpegPath =
  process.env['USEE_FFMPEG_EXE'] ?? (existsSync(developmentBuild) ? developmentBuild : undefined);
const correlationId = asCorrelationId('ffmpeg-export-integration');
const preset = EXPORT_PRESETS['mp4-h264-1080p30'];

/** A frame as the renderer sends one: raw RGBA, here a dark field with a box moving across it. */
function frame(width: number, height: number, index: number, count: number): Uint8Array {
  const box = { w: Math.round(width / 6), h: Math.round(height / 4) };
  const left = Math.round(((width - box.w) * index) / Math.max(1, count - 1));
  const top = Math.round((height - box.h) / 2);
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inBox = y >= top && y < top + box.h && x >= left && x < left + box.w;
      pixels.set(inBox ? [242, 190, 50, 255] : [20, 26, 64, 255], (y * width + x) * 4);
    }
  }
  return pixels;
}

/** A page of small print: made-up letters, dark on white, no two pages alike. */
function printedPage(width: number, height: number, seed: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4).fill(255);
  let state = seed;
  const upTo = (count: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % count;
  };
  const stroke = (left: number, top: number, w: number, h: number) => {
    for (let y = top; y < top + h; y += 1) {
      for (let x = left; x < left + w; x += 1) {
        pixels.fill(32, (y * width + x) * 4, (y * width + x) * 4 + 3);
      }
    }
  };
  for (let top = 40; top < height - 40; top += 20) {
    for (let left = 60; left < width - 60; left += 9) {
      stroke(left + upTo(6), top, 1, 11);
      stroke(left, top + upTo(11), 7, 1);
      stroke(left + upTo(4), top + upTo(6), 2, 5);
    }
  }
  return pixels;
}

/** Half a second each of 500, 1,000, 2,000 and 4,000 Hz. */
const TONES = path.resolve('tests/fixtures/tones.m4a');

/** How loud `hz` is in a stretch of 16-bit sound at 48 kHz, 0-1. */
function loudness(sound: Int16Array, hz: number): number {
  let real = 0;
  let imaginary = 0;
  sound.forEach((sample, index) => {
    const angle = (2 * Math.PI * hz * index) / 48_000;
    real += sample * Math.cos(angle);
    imaginary += sample * Math.sin(angle);
  });
  return (2 * Math.hypot(real, imaginary)) / sound.length / 32_768;
}

/** What each picture of an MP4 takes, in bytes: its `stsz` box. */
function pictureSizes(mp4: Buffer): number[] {
  const box = mp4.indexOf('stsz');
  return Array.from({ length: mp4.readUInt32BE(box + 12) }, (_, index) =>
    mp4.readUInt32BE(box + 16 + index * 4),
  );
}

function runtimeAt(executablePath: string): VerifiedFfmpegRuntime {
  return {
    executablePath,
    manifest: {
      manifestVersion: 1,
      version: '9.0.2',
      binaryName: 'ffmpeg.exe',
      sha256: 'a'.repeat(64),
      source: { url: 'https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz', revision: 'b'.repeat(40) },
      license: {
        spdx: 'LGPL-2.1-or-later',
        reviewReference: 'integration-test',
        reviewedAt: '2026-11-07T00:00:00.000Z',
      },
      builtAt: '2026-11-07T00:00:00.000Z',
      configureFlags: ['--disable-everything'],
      enabledEncoders: ['aac', 'h264_mf'],
    },
  };
}

/** Where a clip's sound comes from in `TONES`, where it plays and how fast, in microseconds. */
interface SoundClip {
  readonly sourceStartUs: number;
  readonly sourceDurationUs: number;
  readonly timelineStartUs: number;
  readonly speed: number;
}

const toneAssetId = asAssetId('tones-1');

/** A one-second plan at the 1080p30 preset, with these clips of `TONES`, if any. */
function plan(sound: readonly SoundClip[] = []): RenderPlan {
  const videoAssetId = asAssetId('video-1');
  return {
    planVersion: 1,
    projectId: asProjectId('project-1'),
    projectUpdatedAtUs: asTimestampUs(1),
    durationUs: asDurationUs(1_000_000),
    frameRate: preset.frameRate,
    preset,
    assets: [
      {
        id: videoAssetId,
        kind: 'video',
        durationUs: asDurationUs(1_000_000),
        dimensions: { width: 1920, height: 1080 },
        frameRate: preset.frameRate,
        hasAudio: false,
      },
      {
        id: toneAssetId,
        kind: 'audio',
        durationUs: asDurationUs(2_000_000),
        channels: 1,
        sampleRateHz: 48_000,
      },
    ],
    tracks: [
      {
        id: asTrackId('video-track'),
        kind: 'video',
        muted: false,
        clips: [
          {
            id: asClipId('video-clip'),
            assetId: videoAssetId,
            sourceStartUs: 0,
            sourceDurationUs: 1_000_000,
            timelineStartUs: 0,
            timelineDurationUs: 1_000_000,
            speed: 1,
            effects: [],
            pointer: null,
          },
        ],
      },
      {
        id: asTrackId('sound-track'),
        kind: 'audio',
        muted: false,
        clips: sound.map((clip, index) => ({
          id: asClipId(`sound-clip-${index}`),
          assetId: toneAssetId,
          timelineDurationUs: clip.sourceDurationUs / clip.speed,
          effects: [],
          pointer: null,
          ...clip,
        })),
      },
    ],
    analysisRuns: [],
    canvas: DEFAULT_CANVAS_STYLE,
    cursor: DEFAULT_CURSOR_SETTINGS,
    autoZoom: DEFAULT_AUTO_ZOOM_SETTINGS,
  };
}

const cancellation = {
  get isCancellationRequested() {
    return false;
  },
  throwIfCancellationRequested() {},
};

describe.skipIf(ffmpegPath === undefined || !existsSync(ffmpegPath))(
  'the export worker against a real FFmpeg build',
  () => {
    const executablePath = ffmpegPath ?? '';
    let root = '';

    beforeEach(async () => {
      root = await mkdtemp(path.join(tmpdir(), 'usee-ffmpeg-export-'));
    });

    afterEach(async () => {
      await rm(root, { recursive: true, force: true });
    });

    it('finds every component the export commands use in the build', async () => {
      const probed = await probeFfmpegCapabilities(runtimeAt(executablePath), correlationId);
      // A build without the mp4 muxer, the null sink's encoders or the decoders is refused here.
      expect(probed).toEqual(
        ok({ runtimeVersion: '9.0.2', videoEncoders: ['h264_mf'], audioEncoders: ['aac'] }),
      );
    });

    /** Exports a second of frames as the app does, and gives what it would publish. */
    async function exportSecond(
      frameAt: (index: number) => Uint8Array,
      sound: readonly SoundClip[] = [],
    ) {
      const runtime = runtimeAt(executablePath);
      const probed = await probeFfmpegCapabilities(runtime, correlationId);
      if (!probed.ok) {
        throw new Error(`The build is incomplete: ${probed.error.code}`);
      }
      const exportPlan = plan(sound);
      const job: ExportJob = {
        id: asJobId('export-1'),
        projectId: exportPlan.projectId,
        state: 'queued',
        preset,
        destinationPath: path.join(root, 'export.mp4'),
        createdAtUs: asTimestampUs(1),
      };
      const published: { artifact: ValidatedExportArtifact; bytes: Buffer }[] = [];
      const worker = createFfmpegExportWorker({
        runtime,
        capabilities: probed.value,
        frameSource: {
          async stream(_job, _plan, _cancellation, writeFrame) {
            for (let index = 0; index < 30; index += 1) {
              await writeFrame(frameAt(index), (index + 1) / 30);
            }
            return ok(undefined);
          },
        },
        mediaPaths: { resolve: () => Promise.resolve(ok({ [toneAssetId]: TONES })) },
        publisher: {
          async publish(artifact) {
            const bytes = await readFile(path.join(root, 'work', job.id, 'output.partial.mp4'));
            published.push({ artifact, bytes });
            return ok(undefined);
          },
        },
        workRoot: path.join(root, 'work'),
        createCorrelationId: () => correlationId,
      });
      const result = await worker.run(job, exportPlan, 'a'.repeat(64), cancellation, () => {});
      expect(result).toEqual(ok(undefined));
      const [output] = published;
      if (output === undefined) throw new Error('Nothing was published.');
      return output;
    }

    it('exports raw frames to an MP4 that decodes cleanly, and publishes its hash', async () => {
      const { artifact, bytes } = await exportSecond((index) => frame(1920, 1080, index, 30));
      expect(artifact.sizeBytes).toBe(bytes.length);
      expect(artifact.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      // An MP4, not QuickTime: the brand FFmpeg's mp4 muxer writes.
      expect(bytes.subarray(4, 12).toString('latin1')).toBe('ftypisom');
    }, 120_000);

    it('gives a new page all the room it needs, and one that stands still next to none', async () => {
      const pages = [printedPage(1920, 1080, 1), printedPage(1920, 1080, 2)] as const;
      const { bytes } = await exportSecond((index) => pages[index < 15 ? 0 : 1]);
      const sizes = pictureSizes(bytes);
      expect(sizes).toHaveLength(30);
      // Kept to its bitrate, no picture got more than 270 KB, and every still one 33 KB of padding.
      expect(sizes[15]).toBeGreaterThan(400_000);
      expect(Math.max(...sizes.slice(10, 15), ...sizes.slice(25))).toBeLessThan(2_000);
    }, 120_000);

    it('keeps the sound of each clip in its place, also of one that starts partway into its recording', async () => {
      const { bytes } = await exportSecond(
        (index) => frame(1920, 1080, index, 30),
        // 500 Hz; then, with 1,000 Hz cut out, 2,000 Hz; then 4,000 Hz at double speed.
        [
          { sourceStartUs: 0, sourceDurationUs: 500_000, timelineStartUs: 0, speed: 1 },
          {
            sourceStartUs: 1_000_000,
            sourceDurationUs: 250_000,
            timelineStartUs: 500_000,
            speed: 1,
          },
          {
            sourceStartUs: 1_500_000,
            sourceDurationUs: 500_000,
            timelineStartUs: 750_000,
            speed: 2,
          },
        ],
      );
      const exported = path.join(root, 'sound.mp4');
      const decoded = path.join(root, 'sound.mov');
      await writeFile(exported, bytes);
      const decode = ['-i', exported, '-vn', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'mov', decoded];
      expect(spawnSync(executablePath, ['-v', 'error', ...decode]).status).toBe(0);
      const movie = await readFile(decoded);
      const start = movie.indexOf('mdat') + 4;
      const sound = Int16Array.from({ length: 48_000 }, (_, index) =>
        movie.readInt16LE(start + index * 2),
      );
      const heard = [0, 0.5, 0.75].map((from) => {
        const stretch = sound.subarray((from + 0.05) * 48_000, (from + 0.2) * 48_000);
        return [500, 1_000, 2_000, 4_000].filter((hz) => loudness(stretch, hz) > 0.02);
      });
      expect(heard).toEqual([[500], [2_000], [4_000]]);
    }, 120_000);

    it('fails validation on a damaged MP4 instead of printing errors and passing', async () => {
      // A short, valid MP4 from the worker, then its first 40 KB alone.
      const { bytes } = await exportSecond((index) => frame(1920, 1080, index, 30));
      const damaged = path.join(root, 'damaged.mp4');
      await writeFile(damaged, bytes.subarray(0, Math.min(40_000, bytes.length - 1)));
      // The worker's validation command, as it sends it.
      const validate = (file: string) =>
        spawnSync(
          executablePath,
          ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-i', file].concat([
            '-map',
            '0:v:0',
            '-map',
            '0:a?',
            '-f',
            'null',
            '-',
          ]),
          { encoding: 'utf8' },
        ).status;
      expect(validate(damaged)).not.toBe(0);
    }, 120_000);
  },
);
