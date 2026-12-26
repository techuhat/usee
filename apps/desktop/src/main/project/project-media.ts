import { randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { resolveFileNoSymlinks } from '@usee/adapter-project-fs';

import { RENDERER_SCHEME } from '../renderer-origin';

export const MEDIA_HOST = 'media';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export interface MediaFile {
  readonly filePath: string;
  readonly contentType: string;
}

interface RegisteredMediaFile extends MediaFile {
  readonly root?: string;
  readonly relativePath?: string;
}

export interface PlayableAsset {
  readonly id: string;
  /** Bundle-relative, already validated by the manifest schema. */
  readonly relativePath: string;
}

/**
 * The open project's media as `app://media/<token>/<asset id>` URLs
 * (docs/security.md, "Safe file policy"). Only that project's managed assets
 * resolve, and only while it is open: every open draws a new token, so a URL
 * kept from an earlier project reaches nothing.
 */
export class ProjectMedia {
  #token: string | undefined;
  #files = new Map<string, RegisteredMediaFile>();
  #leases = new Map<string, ReadonlyMap<string, RegisteredMediaFile>>();

  /** Publishes a project's media as it opens, under a new token. */
  publish(projectRoot: string, assets: readonly PlayableAsset[]): void {
    this.#token = randomBytes(16).toString('hex');
    this.update(projectRoot, assets);
  }

  /** Publishes the media the open project holds now; the URLs given out for it stay as they are. */
  update(projectRoot: string, assets: readonly PlayableAsset[]): void {
    const root = path.resolve(projectRoot);
    const files = new Map<string, RegisteredMediaFile>();
    for (const asset of assets) {
      const filePath = path.resolve(root, ...asset.relativePath.split('/'));
      const relative = path.relative(root, filePath);
      const contentType = CONTENT_TYPES[path.extname(filePath).toLowerCase()];
      if (
        contentType !== undefined &&
        relative !== '' &&
        !relative.startsWith('..') &&
        !path.isAbsolute(relative)
      ) {
        files.set(asset.id, { filePath, contentType, root, relativePath: asset.relativePath });
      }
    }
    this.#files = files;
  }

  clear(): void {
    this.#token = undefined;
    this.#files = new Map();
  }

  /** A media URL set kept alive for an export even if its project closes. */
  leaseAssets(
    paths: Readonly<Record<string, string>>,
    confinementRoot?: string,
  ): {
    readonly urlFor: (assetId: string) => string | undefined;
    readonly release: () => void;
  } {
    const token = randomBytes(16).toString('hex');
    const root = confinementRoot === undefined ? undefined : path.resolve(confinementRoot);
    const files = new Map<string, RegisteredMediaFile>();
    for (const [assetId, filePath] of Object.entries(paths)) {
      const contentType = CONTENT_TYPES[path.extname(filePath).toLowerCase()];
      if (!path.isAbsolute(filePath) || contentType === undefined) {
        continue;
      }
      if (root !== undefined) {
        const relative = path.relative(root, path.resolve(filePath));
        if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
          continue;
        }
        files.set(assetId, {
          filePath,
          contentType,
          root,
          relativePath: relative.split(path.sep).join('/'),
        });
      } else {
        files.set(assetId, { filePath, contentType });
      }
    }
    this.#leases.set(token, files);
    return {
      urlFor: (assetId) =>
        files.has(assetId) ? `${RENDERER_SCHEME}://${MEDIA_HOST}/${token}/${assetId}` : undefined,
      release: () => this.#leases.delete(token),
    };
  }

  /** Where the renderer loads an asset; undefined when it has no playable media. */
  urlFor(assetId: string): string | undefined {
    return this.#token !== undefined && this.#files.has(assetId)
      ? `${RENDERER_SCHEME}://${MEDIA_HOST}/${this.#token}/${assetId}`
      : undefined;
  }

  #lookup(requestUrl: string): RegisteredMediaFile | undefined {
    let url: URL;
    try {
      url = new URL(requestUrl);
    } catch {
      return undefined;
    }
    if (url.protocol !== `${RENDERER_SCHEME}:` || url.host !== MEDIA_HOST) {
      return undefined;
    }
    const [empty, token, assetId, ...rest] = url.pathname.split('/');
    if (empty !== '' || token === undefined || assetId === undefined || rest.length > 0) {
      return undefined;
    }
    const files = token === this.#token ? this.#files : this.#leases.get(token);
    return files?.get(assetId);
  }

  resolve(requestUrl: string): MediaFile | undefined {
    const entry = this.#lookup(requestUrl);
    return entry === undefined
      ? undefined
      : { filePath: entry.filePath, contentType: entry.contentType };
  }

  /**
   * Resolves a media URL and verifies on disk that it is a regular file inside
   * its project root with no symbolic links along the path.
   */
  async resolveSafe(requestUrl: string): Promise<MediaFile | undefined> {
    const entry = this.#lookup(requestUrl);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.root !== undefined && entry.relativePath !== undefined) {
      const safePath = await resolveFileNoSymlinks(entry.root, entry.relativePath);
      return safePath === undefined
        ? undefined
        : { filePath: safePath, contentType: entry.contentType };
    }
    try {
      const info = await lstat(entry.filePath);
      if (info.isSymbolicLink() || !info.isFile()) {
        return undefined;
      }
      return { filePath: entry.filePath, contentType: entry.contentType };
    } catch {
      return undefined;
    }
  }
}
