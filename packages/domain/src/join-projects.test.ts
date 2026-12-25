import { describe, expect, it } from 'vitest';

import {
  asAssetId,
  asClipId,
  asDurationUs,
  asEffectId,
  asProjectId,
  asRecordingSessionId,
  asSchemaVersion,
  asTimelineId,
  asTimestampUs,
  asTrackId,
} from '@usee/contracts';

import { DEFAULT_AUTO_ZOOM_SETTINGS } from './analysis';
import { DEFAULT_CANVAS_STYLE } from './canvas';
import { DEFAULT_CURSOR_SETTINGS, type ZoomEffect } from './effects';
import { withRecordingsOf, withTimelineOf } from './join-projects';
import type { Project } from './project';
import type { Clip, TimelineTrack } from './timeline';
import { clipEndUs, timelineDurationUs } from './timeline-edit';

const SECOND = 1_000_000;

/** A clip of `session`'s recording: source start, length on the timeline, start there, in seconds. */
function clip(session: string, name: string, start: number, length: number, at: number): Clip {
  return {
    id: asClipId(`${session}-${name}`),
    assetId: asAssetId(`${session}-recording`),
    sourceRange: {
      startUs: asTimestampUs(start * SECOND),
      durationUs: asDurationUs(length * SECOND),
    },
    timelineStartUs: asTimestampUs(at * SECOND),
    effects: [],
  };
}

const track = (kind: TimelineTrack['kind'], id: string, clips: readonly Clip[]): TimelineTrack => ({
  id: asTrackId(id),
  kind,
  muted: false,
  clips,
});

/** A project of one recording session, ten seconds long. */
function projectOf(session: string, ...tracks: readonly TimelineTrack[]): Project {
  const frameRate = { numerator: 30, denominator: 1 };
  return {
    id: asProjectId(`${session}-project`),
    schemaVersion: asSchemaVersion(1),
    title: session,
    createdAtUs: asTimestampUs(0),
    updatedAtUs: asTimestampUs(0),
    assets: [
      {
        id: asAssetId(`${session}-recording`),
        kind: 'video',
        createdAtUs: asTimestampUs(0),
        durationUs: asDurationUs(10 * SECOND),
        relativePath: `media/originals/${session}/recording.mp4`,
        dimensions: { width: 1280, height: 720 },
        frameRate,
        hasAudio: true,
      },
    ],
    recordingSessions: [
      {
        id: asRecordingSessionId(session),
        startedAtUs: asTimestampUs(0),
        sources: [],
        videoAssetIds: [asAssetId(`${session}-recording`)],
        audioAssetIds: [],
      },
    ],
    analysisRuns: [
      {
        kind: 'camera-track',
        id: `${session}-camera`,
        sessionId: asRecordingSessionId(session),
        provenance: {
          strategy: 'pointer-focus',
          strategyVersion: 2,
          producer: 'usee 0.1.5',
          inputSha256: 'a'.repeat(64),
          generatedAt: '2026-12-25T00:00:00.000Z',
        },
        zooms: [],
      },
    ],
    timeline: { id: asTimelineId(`${session}-timeline`), frameRate, tracks },
    settings: {
      defaultFrameRate: frameRate,
      previewQuality: 'full',
      colorSpace: 'sdr',
      cursor: DEFAULT_CURSOR_SETTINGS,
      autoZoom: DEFAULT_AUTO_ZOOM_SETTINGS,
      canvas: DEFAULT_CANVAS_STYLE,
    },
  };
}

let ids = 0;
const context = {
  newClipId: () => asClipId(`clip-${(ids += 1)}`),
  newEffectId: () => asEffectId(`effect-${(ids += 1)}`),
};

const first = projectOf(
  'first',
  track('video', 'first-video', [clip('first', 'a', 0, 4, 0), clip('first', 'b', 6, 3, 4)]),
);

/** Each clip of a track as [recording, source start, start on the timeline], in seconds. */
const played = (timelineTrack: TimelineTrack | undefined) =>
  timelineTrack?.clips.map(({ assetId, sourceRange, timelineStartUs }) => [
    assetId.replace('-recording', ''),
    sourceRange.startUs / SECOND,
    timelineStartUs / SECOND,
  ]);

describe('the recordings of another project', () => {
  it('come with their sessions and generated cameras, its images do not', () => {
    const second = projectOf('second', track('video', 'second-video', []));
    const withImage: Project = {
      ...second,
      assets: [
        ...second.assets,
        {
          id: asAssetId('image-beach'),
          kind: 'image',
          createdAtUs: asTimestampUs(0),
          relativePath: 'media/originals/images/beach.png',
        },
      ],
    };
    const joined = withRecordingsOf(first, withImage);
    expect(joined.assets).toEqual([...first.assets, ...second.assets]);
    expect(joined.recordingSessions).toEqual([
      ...first.recordingSessions,
      ...second.recordingSessions,
    ]);
    expect(joined.analysisRuns).toEqual([...first.analysisRuns, ...second.analysisRuns]);
    expect(joined.timeline).toBe(first.timeline);
    expect(joined.settings).toBe(first.settings);
  });

  it('are there once, however often they are joined', () => {
    const second = projectOf('second', track('video', 'second-video', []));
    const once = withRecordingsOf(first, second);
    expect(withRecordingsOf(once, second)).toEqual(once);
    expect(withRecordingsOf(once, first)).toEqual(once);
  });
});

describe('the timeline of another project', () => {
  it('goes after the end of this one, cut, timed and zoomed as it is', () => {
    const zoom: ZoomEffect = {
      id: asEffectId('second-zoom'),
      kind: 'zoom',
      range: { startUs: asTimestampUs(2 * SECOND), durationUs: asDurationUs(SECOND) },
      enabled: true,
      poses: [
        {
          timestampUs: asTimestampUs(2 * SECOND),
          value: { anchor: { x: 0.5, y: 0.5 }, scale: 2 },
          easing: 'ease-in-out',
        },
      ],
      easeInUs: 300_000,
      easeOutUs: 300_000,
      easing: 'ease-in-out',
    };
    const fast: Clip = { ...clip('second', 'c', 2, 4, 0), speed: 2, effects: [zoom] };
    const second = projectOf(
      'second',
      track('video', 'second-video', [fast, clip('second', 'd', 8, 2, 2)]),
    );
    const joined = withTimelineOf(first, second, context);
    expect(played(joined.timeline.tracks[0])).toEqual([
      ['first', 0, 0],
      ['first', 6, 4],
      ['second', 2, 7],
      ['second', 8, 9],
    ]);
    expect(joined.timeline.tracks).toHaveLength(1);
    expect(timelineDurationUs(joined.timeline)).toBe(11 * SECOND);
    const clips = joined.timeline.tracks[0]?.clips ?? [];
    expect(clips[2]).toMatchObject({ speed: 2, sourceRange: fast.sourceRange });
    expect(clips[2]?.effects).toEqual([{ ...zoom, id: clips[2]?.effects[0]?.id }]);
    // Its own IDs: the other project's may be here already.
    const all = clips.flatMap(({ id, effects }) => [id, ...effects.map((effect) => effect.id)]);
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain('second-c');
    expect(all).not.toContain('second-zoom');
  });

  it('keeps sound and picture together when one of the two projects has them on two tracks', () => {
    const second = projectOf(
      'second',
      track('video', 'second-video', [clip('second', 'v', 0, 5, 0)]),
      track('audio', 'second-audio', [clip('second', 's', 0, 5.2, 0)]),
    );
    const joined = withTimelineOf(first, second, context);
    expect(joined.timeline.tracks.map(({ id, kind }) => [id, kind])).toEqual([
      ['first-video', 'video'],
      ['second-audio', 'audio'],
    ]);
    expect(played(joined.timeline.tracks[1])).toEqual([['second', 0, 7]]);
    // The next one starts after whichever track lasts longest.
    const again = withTimelineOf(joined, second, context);
    expect(played(again.timeline.tracks[0])?.at(-1)).toEqual(['second', 0, 12.2]);
    expect(played(again.timeline.tracks[1])?.at(-1)).toEqual(['second', 0, 12.2]);
    expect(again.timeline.tracks).toHaveLength(2);
    expect(Math.max(...again.timeline.tracks.flatMap((t) => t.clips.map(clipEndUs)))).toBe(
      17.4 * SECOND,
    );
  });

  it('leaves how the project looks alone, but keeps off the zooms that were turned off', () => {
    const second = projectOf('second', track('video', 'v', [clip('second', 'c', 0, 1, 0)]));
    const looks: Project = {
      ...second,
      settings: {
        ...second.settings,
        cursor: { ...second.settings.cursor, size: 3 },
        canvas: { ...second.settings.canvas, aspect: '9:16' },
        autoZoom: { enabled: false, scale: 4, disabled: ['second-zoom-1', 'shared'] },
      },
    };
    const mine: Project = {
      ...first,
      settings: {
        ...first.settings,
        autoZoom: { ...first.settings.autoZoom, disabled: ['first-zoom-2', 'shared'] },
      },
    };
    const joined = withTimelineOf(mine, looks, context);
    expect(joined.settings).toEqual({
      ...mine.settings,
      autoZoom: {
        ...mine.settings.autoZoom,
        disabled: ['first-zoom-2', 'shared', 'second-zoom-1'],
      },
    });
    expect(joined.title).toBe('first');
    expect(joined.id).toBe(first.id);
  });
});
