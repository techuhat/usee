/** A project is a directory with this suffix (ADR-004). */
export const PROJECT_BUNDLE_EXTENSION = '.screenproj';

/** The canonical, versioned semantic project document at the bundle root. */
export const MANIFEST_FILE_NAME = 'manifest.json';

/** The manifest as it stood before the latest save: the recovery checkpoint. */
export const MANIFEST_CHECKPOINT_PATH = 'recovery/checkpoints/manifest.json';

/** Bundle-relative path of an image the user added, named after what it holds, never its file. */
export function imagePath(name: string, extension: string): string {
  return `media/originals/images/${name}.${extension}`;
}
