import { asTimestampUs } from '@usee/contracts';

import type { Project } from './project';
import type { Clip, TimelineTrack } from './timeline';
import { timelineDurationUs, type TimelineEditContext } from './timeline-edit';

/** `items`, and after them those of `more` whose ID none of them has. */
function union<Item extends { readonly id: string }>(
  items: readonly Item[],
  more: readonly Item[],
): readonly Item[] {
  const known = new Set(items.map((item) => item.id));
  return [...items, ...more.filter((item) => !known.has(item.id))];
}

/**
 * The project with the recordings of `other` beside its own (ADR-022): their
 * media, sessions and generated camera tracks. No clip plays them yet, so
 * nothing changes for a viewer and there is nothing to undo.
 */
export function withRecordingsOf(project: Project, other: Project): Project {
  return {
    ...project,
    assets: union(
      project.assets,
      // An image is the other project's background, which this one does not take over.
      other.assets.filter((asset) => asset.kind !== 'image'),
    ),
    recordingSessions: union(project.recordingSessions, other.recordingSessions),
    analysisRuns: union(project.analysisRuns, other.analysisRuns),
  };
}

/**
 * The project with everything `other` plays put after its own end: the cuts,
 * the speeds and the effects as they are there, and the generated zooms that
 * are turned off there turned off here too. Everything else about how it looks
 * stays this project's own. `withRecordingsOf` brings what the clips play.
 */
export function withTimelineOf(
  project: Project,
  other: Project,
  context: Omit<TimelineEditContext, 'assets'>,
): Project {
  const endUs = timelineDurationUs(project.timeline);
  // New IDs, as the same recording can be put after itself.
  const moved = (clip: Clip): Clip => ({
    ...clip,
    id: context.newClipId(),
    timelineStartUs: asTimestampUs(clip.timelineStartUs + endUs),
    effects: clip.effects.map((effect) => ({ ...effect, id: context.newEffectId() })),
  });
  const tracks: TimelineTrack[] = [...project.timeline.tracks];
  for (const track of other.timeline.tracks) {
    const clips = track.clips.map(moved);
    const index = tracks.findIndex((candidate) => candidate.kind === track.kind);
    const own = tracks[index];
    if (own === undefined) {
      tracks.push({ ...track, clips });
    } else {
      tracks[index] = { ...own, clips: [...own.clips, ...clips] };
    }
  }
  const { autoZoom } = project.settings;
  return {
    ...project,
    timeline: { ...project.timeline, tracks },
    settings: {
      ...project.settings,
      autoZoom: {
        ...autoZoom,
        disabled: [...new Set([...autoZoom.disabled, ...other.settings.autoZoom.disabled])],
      },
    },
  };
}
