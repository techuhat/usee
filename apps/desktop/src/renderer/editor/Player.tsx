import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useStore } from 'zustand';

import type { ProjectSnapshot } from '@usee/contracts';
import {
  composeFrame,
  FULL_FRAME,
  isCropView,
  pointerTimeOrigin,
  type CursorPath,
} from '@usee/domain';

import { autoZoomLayer } from './auto-zoom';
import { CameraProjector } from './camera-projection';
import {
  clipToPicture,
  drawFrame,
  fitCanvas,
  outputCanvasSize,
  paintCanvas,
  paintShadow,
  tracePicture,
} from './compositor';
import { PictureAspect } from './picture-aspect';
import type { PlaybackStore } from './playback-store';
import {
  clamp,
  clipAt,
  clipEndUs,
  continuesMedia,
  frameDurationUs,
  nextClip,
  previewTrack,
  sourceTimeUs,
  timelineTimeUs,
  type SnapshotClip,
  type SnapshotTrack,
} from './timeline-math';
import { frameEndUs, grabFrame, isFrameAt } from './video-frame';

type SnapshotAsset = ProjectSnapshot['assets'][number];

/** How many animation frames a paused seek may take to reach its frame. */
const SETTLE_ATTEMPTS = 12;

/** Where a picture of `source`'s shape sits in the 16:9 player, in percent of it. */
function stageStyle(source: { readonly width: number; readonly height: number }): CSSProperties {
  const share = source.width / source.height / (16 / 9);
  return share >= 1
    ? { left: 0, width: '100%', top: `${(100 - 100 / share) / 2}%`, height: `${100 / share}%` }
    : { top: 0, height: '100%', left: `${(100 - 100 * share) / 2}%`, width: `${100 * share}%` };
}

export interface PlayerProps {
  readonly project: ProjectSnapshot;
  readonly playback: PlaybackStore;
  /** Derived cursor paths by pointer stream ID. */
  readonly cursorPaths: ReadonlyMap<string, CursorPath>;
  /** The canvas's image background, once it has loaded. */
  readonly backgroundImage: ImageBitmap | undefined;
  /** Shows the whole frame, without the camera, while an effect is edited over it. */
  readonly fullFrame: boolean;
  /** Drawn over the picture, in a box exactly covering it. */
  readonly children?: ReactNode;
}

/**
 * Plays the edited timeline through one <video> element and draws each of
 * its frames onto a canvas with the clip's effects and the recorded cursor
 * (composeFrame in packages/domain, which export uses too). The clip under
 * the playhead picks the media and the source time, and playback jumps the
 * media at each cut; the halves of a split run on without a seek. A
 * recording's own audio plays with its video; a separate audio track is not
 * previewed yet.
 */
export function Player({
  project,
  playback,
  cursorPaths,
  backgroundImage,
  fullFrame,
  children,
}: PlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentClip = useRef<SnapshotClip | undefined>(undefined);
  const [sourceSize, setSourceSize] = useState({ width: 16, height: 9 });
  const [projector] = useState(() => new CameraProjector());
  const playing = useStore(playback, (state) => state.playing);
  const seekVersion = useStore(playback, (state) => state.seekVersion);
  const playheadUs = useStore(playback, (state) => state.playheadUs);

  // Snapshots also arrive when only the save state changed; these keep their
  // identity until their contents change, so nothing is re-seeked or redrawn for nothing.
  const trackJson = JSON.stringify(previewTrack(project) ?? null);
  const track = useMemo(
    () => (JSON.parse(trackJson) as SnapshotTrack | null) ?? undefined,
    [trackJson],
  );
  const assetsJson = JSON.stringify(project.assets);
  const assets = useMemo(
    () => new Map((JSON.parse(assetsJson) as SnapshotAsset[]).map((asset) => [asset.id, asset])),
    [assetsJson],
  );
  // Where each clip plays from: an edit to effects alone needs no seek.
  const layout = JSON.stringify(
    track?.clips.map((clip) => [
      clip.id,
      clip.assetId,
      clip.sourceStartUs,
      clip.durationUs,
      clip.timelineStartUs,
    ]) ?? null,
  );
  const cursorJson = JSON.stringify(project.cursor);
  const cursorSettings = useMemo(
    () => JSON.parse(cursorJson) as ProjectSnapshot['cursor'],
    [cursorJson],
  );
  // The generated camera layer under each asset's clips, while auto-zoom is on.
  const autoZoomJson = JSON.stringify(project.autoZoom);
  const autoZooms = useMemo(() => {
    const settings = JSON.parse(autoZoomJson) as ProjectSnapshot['autoZoom'];
    return new Map([...assets.values()].map((asset) => [asset.id, autoZoomLayer(asset, settings)]));
  }, [assets, autoZoomJson]);
  const autoTurn3d = project.autoZoom.turn3d ?? 0;
  // The output canvas style; while an effect is edited, the picture shows plain.
  const canvasJson = JSON.stringify(project.canvas);
  const canvasStyle = useMemo(
    () => JSON.parse(canvasJson) as ProjectSnapshot['canvas'],
    [canvasJson],
  );
  const halfFrameUs = frameDurationUs(project.frameRate) / 2;

  /**
   * Draws the video's current frame with its effects: paused, at the playhead;
   * playing, at the moment the video will have come to `aheadMs` from now, when
   * the display shows the canvas. The canvas's `data-frame-us`,
   * `data-frame-end-us` and `data-source-us` say which frame it shows, until
   * when that one lasts, and which moment is drawn over it. Returns whether the
   * frame drawn is the one at the video's position, which a seek may not have
   * reached yet.
   */
  const paint = useEffectEvent((aheadMs = 0): boolean => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    const context = canvas?.getContext('2d');
    if (canvas === null || video === null || context === null || context === undefined) {
      return true;
    }
    // The clip's latest version: an edit to its effects alone replaces it without a seek.
    const playingClip = currentClip.current;
    const clip =
      playingClip === undefined
        ? undefined
        : (track?.clips.find((candidate) => candidate.id === playingClip.id) ?? playingClip);
    const asset = clip === undefined ? undefined : assets.get(clip.assetId);
    if (clip === undefined || asset === undefined || video.dataset['mediaUrl'] !== asset.mediaUrl) {
      context.fillStyle = '#000';
      context.fillRect(0, 0, canvas.width, canvas.height);
      delete canvas.dataset['sourceUs'];
      delete canvas.dataset['frameUs'];
      delete canvas.dataset['frameEndUs'];
      return true;
    }
    // One snapshot for every layer, so they all show the same frame.
    const source = grabFrame(video);
    if (source === undefined) {
      return false; // keeps the last frame until this one has loaded
    }
    try {
      const { playing: isPlaying, playheadUs: timeUs } = playback.getState();
      const frameUs = source.timestamp;
      const endUs = frameEndUs(source, 2 * halfFrameUs);
      const positionUs = video.currentTime * 1_000_000;
      if (
        isPlaying &&
        (endUs <= clip.sourceStartUs || frameUs >= sourceTimeUs(clip, clipEndUs(clip)))
      ) {
        return true; // just after a cut, the video still holds a frame from before it
      }
      // While a frame stays, the cursor and the camera move on over it; they
      // never run ahead of the picture or fall behind it.
      const sourceUs = isPlaying
        ? clamp(positionUs + aheadMs * 1_000 * clip.speed, frameUs, endUs)
        : sourceTimeUs(clip, timeUs);
      const frameSize = { width: source.displayWidth, height: source.displayHeight };
      const path = asset.pointer === null ? undefined : cursorPaths.get(asset.pointer.streamId);
      const composed = composeFrame(
        clip.effects,
        sourceUs,
        asset.pointer === null || path === undefined
          ? undefined
          : {
              path,
              sessionStartUs: pointerTimeOrigin(asset.pointer),
              settings: cursorSettings,
            },
        autoZooms.get(asset.id),
        autoTurn3d,
      );
      const frame = fullFrame ? { ...composed, camera: FULL_FRAME } : composed;
      // While editing an effect the picture shows plain; otherwise on the styled canvas.
      if (fullFrame) {
        fitCanvas(canvas, frameSize);
        drawFrame(context, source, frameSize, frame);
      } else {
        // The first clip gives the canvas its shape and size, whichever recording plays now.
        const first = track?.clips[0];
        const firstAsset = first === undefined ? undefined : assets.get(first.assetId);
        fitCanvas(canvas, outputCanvasSize(canvasStyle, firstAsset?.dimensions ?? frameSize));
        const place = paintCanvas(context, canvasStyle, frameSize, source, backgroundImage);
        const motionBlur = canvasStyle.motionBlur ?? 0;
        if (isCropView(frame.camera)) {
          paintShadow(context, canvasStyle, () => tracePicture(context, place));
          context.save();
          clipToPicture(context, place);
          drawFrame(context, source, frameSize, frame, place, motionBlur);
          context.restore();
        } else {
          // Turned or pulled back: the picture floats over the canvas as a card.
          projector.draw(context, source, frameSize, frame, place, canvasStyle, motionBlur);
        }
      }
      canvas.dataset['sourceUs'] = String(Math.round(sourceUs));
      canvas.dataset['frameUs'] = String(frameUs);
      canvas.dataset['frameEndUs'] = String(endUs);
      return isFrameAt(source, positionUs, 2 * halfFrameUs);
    } finally {
      source.close();
    }
  });

  /** Shows the frame at a timeline time: the clip there, its media, its source time. */
  const show = useEffectEvent((timeUs: number) => {
    const video = videoRef.current;
    if (video === null) {
      return;
    }
    const clip = clipAt(track, timeUs);
    currentClip.current = clip;
    const url = clip === undefined ? undefined : assets.get(clip.assetId)?.mediaUrl;
    if (clip === undefined || url === undefined) {
      video.pause();
      paint();
      return;
    }
    if (video.dataset['mediaUrl'] !== url) {
      video.dataset['mediaUrl'] = url;
      video.src = url;
    }
    // The clip plays at its own speed; its sound follows, keeping its pitch.
    video.playbackRate = clip.speed;
    video.currentTime = sourceTimeUs(clip, timeUs) / 1_000_000;
    if (playback.getState().playing) {
      void video.play().catch(() => playback.getState().setPlaying(false));
    }
  });

  /** One step of playback with the video as the clock; false once playback has stopped. */
  const follow = useEffectEvent((): boolean => {
    const video = videoRef.current;
    const clip = currentClip.current;
    if (video === null || track === undefined || clip === undefined) {
      playback.getState().setPlaying(false);
      return false;
    }
    const timeUs = timelineTimeUs(clip, Math.round(video.currentTime * 1_000_000));
    if (!video.ended && timeUs < clipEndUs(clip) - halfFrameUs) {
      playback.getState().advance(Math.max(clip.timelineStartUs, timeUs));
      return true;
    }
    const next = nextClip(track, clip);
    if (next === undefined) {
      playback.getState().advance(clipEndUs(clip));
      playback.getState().setPlaying(false);
      return false;
    }
    playback.getState().advance(next.timelineStartUs);
    if (continuesMedia(clip, next)) {
      currentClip.current = next;
    } else {
      show(next.timelineStartUs);
    }
    return true;
  });

  // A seek, a changed layout or another project: show the frame under the playhead.
  useEffect(() => {
    show(playback.getState().playheadUs);
  }, [seekVersion, layout, assets, playback]);

  useEffect(() => {
    const video = videoRef.current;
    if (video !== null) {
      video.muted = track?.muted ?? false;
    }
  }, [track]);

  // While playing, the video is the clock: follow it, cross cuts, stop at the
  // end, and draw at every refresh of the display, as the cursor moves between
  // the recording's pictures too.
  useEffect(() => {
    const video = videoRef.current;
    if (!playing || video === null) {
      return;
    }
    let frame = 0;
    let lastMs = 0;
    // From one refresh to the next: the shortest so far, as some come late.
    let refreshMs = 1_000 / 60;
    const tick = (nowMs: number) => {
      refreshMs = Math.min(refreshMs, nowMs - lastMs);
      lastMs = nowMs;
      if (follow()) {
        paint(nowMs + refreshMs - performance.now());
        frame = requestAnimationFrame(tick);
      }
    };
    // The video is hidden under the canvas, and Chromium keeps a hidden video's
    // frames up with the display only while someone asks for them.
    let nextFrame = 0;
    const onFrame = () => {
      nextFrame = video.requestVideoFrameCallback(onFrame);
    };
    onFrame();
    void video.play().catch(() => playback.getState().setPlaying(false));
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      video.cancelVideoFrameCallback(nextFrame);
      video.pause();
    };
  }, [playing, playback]);

  // Paused, the frame is drawn once the video has it: after loading and after
  // each seek. A seek can report itself done while the video still holds the
  // frame from before it, so this tries again on the next animation frames.
  // (Frame callbacks are not dependable for a paused video under the canvas.)
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) {
      return;
    }
    let retry = 0;
    const settle = (attempt: number) => {
      if (!playback.getState().playing && !paint() && attempt < SETTLE_ATTEMPTS) {
        retry = requestAnimationFrame(() => settle(attempt + 1));
      }
    };
    const onFrameReady = () => {
      cancelAnimationFrame(retry);
      settle(0);
    };
    // The picture's shape places the overlay stage.
    const onMetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setSourceSize({ width: video.videoWidth, height: video.videoHeight });
      }
    };
    video.addEventListener('loadedmetadata', onMetadata);
    video.addEventListener('loadeddata', onFrameReady);
    video.addEventListener('seeked', onFrameReady);
    return () => {
      cancelAnimationFrame(retry);
      video.removeEventListener('loadedmetadata', onMetadata);
      video.removeEventListener('loadeddata', onFrameReady);
      video.removeEventListener('seeked', onFrameReady);
    };
  }, [playback]);

  // New effects, settings, a loaded pointer stream or image: draw the paused frame again.
  useEffect(() => {
    if (!playback.getState().playing) {
      paint();
    }
  }, [
    track,
    assets,
    cursorPaths,
    cursorSettings,
    autoZooms,
    canvasStyle,
    backgroundImage,
    fullFrame,
    playback,
  ]);

  useEffect(() => () => projector.dispose(), [projector]);

  // A resized player: draw the paused frame at the new size.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (!playback.getState().playing) {
        paint();
      }
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [playback]);

  const clipUnderPlayhead = clipAt(track, playheadUs);
  const notice =
    clipUnderPlayhead === undefined
      ? 'Nothing at the playhead'
      : assets.has(clipUnderPlayhead.assetId)
        ? undefined
        : 'This clip’s media is missing';

  return (
    <div className="player">
      <video
        ref={videoRef}
        className="player-video"
        data-testid="preview-video"
        preload="auto"
        crossOrigin="anonymous"
      />
      <canvas ref={canvasRef} className="player-canvas" data-testid="preview-canvas" />
      {children !== undefined && (
        <div className="player-stage" style={stageStyle(sourceSize)} data-testid="preview-stage">
          <PictureAspect value={sourceSize.width / sourceSize.height}>{children}</PictureAspect>
        </div>
      )}
      {notice !== undefined && <p className="player-empty">{notice}</p>}
    </div>
  );
}
