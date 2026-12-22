import { useEffect, useState } from 'react';

import type { ProjectSnapshot } from '@usee/contracts';

import { loadBackgroundImage } from './background-image';

/**
 * The picture behind the open project's recording: undefined while the canvas
 * has none or it is still loading, `failed` when it cannot be shown. It is
 * freed when another takes its place or the editor closes.
 */
export function useBackgroundImage(
  project: ProjectSnapshot | null,
): ImageBitmap | 'failed' | undefined {
  const background = project?.canvas.background;
  const assetId = background?.kind === 'image' ? background.assetId : undefined;
  const url = project?.images.find((image) => image.id === assetId)?.mediaUrl;
  const [loaded, setLoaded] = useState<{
    readonly url: string;
    readonly image: ImageBitmap | 'failed';
  }>();

  useEffect(() => {
    if (url === undefined) {
      return;
    }
    let stopped = false;
    const loading = loadBackgroundImage(url).catch(() => 'failed' as const);
    void loading.then((image) => {
      if (!stopped) setLoaded({ url, image });
    });
    return () => {
      stopped = true;
      // Forgotten before it is freed: the same image may be asked for again.
      setLoaded(undefined);
      void loading.then((image) => {
        if (image !== 'failed') image.close();
      });
    };
  }, [url]);

  if (assetId !== undefined && url === undefined) {
    return 'failed';
  }
  return loaded !== undefined && loaded.url === url ? loaded.image : undefined;
}
