import { useEffect, useRef, useState } from 'react';

import type { ProjectSnapshot } from '@usee/contracts';

import type { FilmstripFrame } from './filmstrip';
import type { FilmstripRequest, FilmstripResponse } from './filmstrip-worker';

/** Each picture is made this many device pixels tall: a clip's height, sharp on a 2× screen. */
const FILMSTRIP_HEIGHT_PX = 100;

type Filmstrips = ReadonlyMap<string, readonly FilmstripFrame[]>;
type SnapshotAsset = ProjectSnapshot['assets'][number];

/**
 * Reads recordings at their keyframes in a background worker, one recording at
 * a time, and shows the pictures as they are made.
 */
class FilmstripReader {
  readonly #show: (strips: Filmstrips) => void;
  readonly #strips = new Map<string, FilmstripFrame[]>();
  #queue = Promise.resolve();
  #worker: Worker | undefined;
  #pending: ReturnType<typeof setTimeout> | undefined;
  #closed = false;

  constructor(show: (strips: Filmstrips) => void) {
    this.#show = show;
  }

  /** Reads those of `recordings` it was not given before, after the ones it was. */
  read(recordings: readonly SnapshotAsset[]): void {
    for (const { id, mediaUrl } of recordings) {
      if (!this.#strips.has(id)) {
        const frames: FilmstripFrame[] = [];
        this.#strips.set(id, frames);
        this.#queue = this.#queue.then(() => this.#readOne(mediaUrl, frames));
      }
    }
  }

  /** Stops, and frees every picture. */
  close(): void {
    this.#closed = true;
    this.#worker?.terminate();
    clearTimeout(this.#pending);
    for (const frame of [...this.#strips.values()].flat()) frame.bitmap.close();
  }

  async #readOne(mediaUrl: string, frames: FilmstripFrame[]): Promise<void> {
    if (this.#closed) return;
    const worker = new Worker(new URL('./filmstrip-worker.ts', import.meta.url), {
      type: 'module',
    });
    this.#worker = worker;
    await new Promise<void>((resolve) => {
      // Bitmaps are made here, in order, so each belongs to this page, not the worker.
      let queue = Promise.resolve();
      worker.onmessage = ({ data }: MessageEvent<FilmstripResponse>) => {
        if (data.type === 'done') {
          void queue.then(resolve);
          return;
        }
        const pixels = new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height);
        queue = queue.then(async () => {
          const bitmap = await createImageBitmap(pixels);
          if (this.#closed) {
            bitmap.close();
            return;
          }
          frames.push({ timeUs: data.timeUs, bitmap });
          this.#publish();
        });
      };
      worker.onerror = () => resolve();
      worker.postMessage({ mediaUrl, height: FILMSTRIP_HEIGHT_PX } satisfies FilmstripRequest);
    });
    worker.terminate();
  }

  /** Pictures land in batches, so the timeline redraws a few times, not per picture. */
  #publish(): void {
    this.#pending ??= setTimeout(() => {
      this.#pending = undefined;
      this.#show(new Map([...this.#strips].map(([id, frames]) => [id, [...frames]])));
    }, 150);
  }
}

/**
 * The timeline's filmstrips: each video recording of the open project, and one
 * joined to it later (ADR-022) once it is there. Closing the project stops the
 * reading and frees the pictures.
 */
export function useFilmstrips(project: ProjectSnapshot | null): Filmstrips {
  const [strips, setStrips] = useState<Filmstrips>(() => new Map());
  const reader = useRef<FilmstripReader | null>(null);
  const videos = project?.assets.filter((asset) => asset.kind === 'video') ?? [];
  const latest = useRef(videos);
  useEffect(() => {
    latest.current = videos;
  });

  const projectId = project?.projectId;
  useEffect(() => {
    if (projectId === undefined) {
      return;
    }
    const opened = new FilmstripReader(setStrips);
    reader.current = opened;
    return () => {
      opened.close();
      setStrips(new Map());
    };
  }, [projectId]);

  const videoIds = videos.map((asset) => asset.id).join(',');
  useEffect(() => reader.current?.read(latest.current), [projectId, videoIds]);

  return strips;
}
