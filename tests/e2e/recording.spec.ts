import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { decodeManifest } from '@usee/project-format';

import { hostExecutable, launchDesktopApp } from './launch-app';
import { chooseSyntheticArea, recordSynthetic } from './record';

// Needs the native host (`npm run build:native`). Records the synthetic test
// pattern, never the real screen.
test.skip(!existsSync(hostExecutable), 'The native recorder host has not been built.');

test('records from the UI and saves one recording as a project', async () => {
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    await expect(page.getByLabel('Microphone')).toHaveValue('');

    const bundle = await recordSynthetic(page, { seconds: 3, withTone: false });
    expect(path.dirname(bundle)).toBe(path.join(launched.dataDirectory, 'projects'));
    await expect(page.getByTestId('timeline-clip')).toHaveCount(1);

    const manifest = decodeManifest(await readFile(path.join(bundle, 'manifest.json'), 'utf8'));
    // Pointer recording is on by default, so the pointer stream comes along as an event asset.
    expect(manifest.ok && manifest.value.project.assets).toEqual([
      expect.objectContaining({ kind: 'video', hasAudio: false }),
      expect.objectContaining({ kind: 'event', eventEncoding: 'jsonl' }),
    ]);

    // Closing the editor returns to Home, where the recording started.
    await page.getByRole('button', { name: 'Home' }).click();
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled();
  } finally {
    await launched.close();
  }
});

test('records what the computer plays when System audio is switched on, and remembers it', async () => {
  test.setTimeout(120_000);
  const dataDirectory = await mkdtemp(path.join(tmpdir(), 'usee-e2e-system-audio-'));
  try {
    const first = await launchDesktopApp({ dataDirectory });
    try {
      const page = await first.app.firstWindow();
      const systemAudio = page.getByRole('switch', { name: 'System audio' });
      await expect(systemAudio).not.toBeChecked();

      // With the synthetic display the host records the synthetic system tone, never real sound.
      const bundle = await recordSynthetic(page, {
        seconds: 3,
        withTone: false,
        systemAudio: true,
      });
      const manifest = decodeManifest(await readFile(path.join(bundle, 'manifest.json'), 'utf8'));
      if (!manifest.ok) throw new Error('The manifest did not decode.');
      expect(manifest.value.project.assets[0]).toMatchObject({ kind: 'video', hasAudio: true });
      const session = manifest.value.project.recordingSessions[0];
      const journal = await readFile(
        path.join(bundle, 'metadata', 'sessions', `${session?.id ?? ''}.journal.ndjson`),
        'utf8',
      );
      expect(journal).toContain('"sources":["system"]');

      // The switch is remembered as on, and only that: never a device.
      const settingsFile = path.join(dataDirectory, 'user-data', 'settings.json');
      await expect
        .poll(async () =>
          existsSync(settingsFile)
            ? (JSON.parse(await readFile(settingsFile, 'utf8')) as Record<string, unknown>)
            : null,
        )
        .toMatchObject({ recording: { systemAudio: true } });
    } finally {
      await first.close();
    }

    // The next start, after a restart too, records what the computer plays until it is switched off.
    const again = await launchDesktopApp({ dataDirectory });
    try {
      const page = await again.app.firstWindow();
      await expect(page.getByRole('switch', { name: 'System audio' })).toBeChecked();
    } finally {
      await again.close();
    }
  } finally {
    await rm(dataDirectory, { recursive: true, force: true });
  }
});

test('records one window at its size, and names it in the project by its ID alone', async () => {
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const bundle = await recordSynthetic(page, { seconds: 2, withTone: false, source: 'window' });

    const text = await readFile(path.join(bundle, 'manifest.json'), 'utf8');
    const manifest = decodeManifest(text);
    if (!manifest.ok) throw new Error('The manifest did not decode.');
    const session = manifest.value.project.recordingSessions[0];
    expect(session?.sources).toEqual([
      { kind: 'window', windowId: 'window-synthetic', coordinateSpace: 'capture' },
    ]);
    expect(manifest.value.project.assets[0]).toMatchObject({
      kind: 'video',
      dimensions: { width: 960, height: 600 },
    });
    // The window's title was for the picker only: neither the project nor its journal holds it.
    const journal = await readFile(
      path.join(bundle, 'metadata', 'sessions', `${session?.id ?? ''}.journal.ndjson`),
      'utf8',
    );
    expect(text).not.toContain('Synthetic test window');
    expect(journal).toContain('"windowId":"window-synthetic"');
    expect(journal).not.toContain('Synthetic test window');
  } finally {
    await launched.close();
  }
});

test('records all screens as one wide picture, and has no area of them', async () => {
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const bundle = await recordSynthetic(page, {
      seconds: 2,
      withTone: false,
      source: 'all-displays',
    });

    const manifest = decodeManifest(await readFile(path.join(bundle, 'manifest.json'), 'utf8'));
    if (!manifest.ok) throw new Error('The manifest did not decode.');
    expect(manifest.value.project.recordingSessions[0]?.sources).toEqual([
      {
        kind: 'display',
        displayId: 'synthetic-all',
        bounds: { x: 0, y: 0, width: 2240, height: 720 },
        coordinateSpace: 'capture',
      },
    ]);
    expect(manifest.value.project.assets[0]).toMatchObject({
      kind: 'video',
      dimensions: { width: 2240, height: 720 },
    });

    // The one of 1280 × 720, then the one of 960 × 600: level at the bottom, and black above it.
    await expect
      .poll(() =>
        page.getByTestId('preview-canvas').evaluate((canvas: HTMLCanvasElement) => {
          const { width, height } = canvas;
          const context = new OffscreenCanvas(width, height).getContext('2d');
          context?.drawImage(canvas, 0, 0);
          return [
            [640, 60],
            [1270, 700],
            [1760, 60],
            [1290, 700],
            [1760, 180],
          ].map(([x = 0, y = 0]) => {
            const [left, top] = [(x / 2240) * width, (y / 720) * height];
            const [red = 0, green = 0, blue = 0] =
              context?.getImageData(Math.floor(left), Math.floor(top), 1, 1).data ?? [];
            return red + green + blue < 24 ? 'black' : 'pattern';
          });
        }),
      )
      .toEqual(['pattern', 'pattern', 'black', 'pattern', 'pattern']);

    // An area lies on one screen.
    await page.getByRole('button', { name: 'Home' }).click();
    const screen = page.getByLabel('Screen');
    await expect(screen).toHaveValue('synthetic-all');
    await page.getByRole('radio', { name: 'Area', exact: true }).click();
    await expect(screen.locator('option[value="synthetic-0"]')).toHaveCount(1);
    await expect(screen.locator('option[value="synthetic-all"]')).toHaveCount(0);
    await expect(screen).not.toHaveValue('synthetic-all');
  } finally {
    await launched.close();
  }
});

test('records an area drawn over a screen, cropped to it', async () => {
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    // The app runs at device scale 1 in E2E, so the picker's pixels are the display's.
    await chooseSyntheticArea(launched.app, page, { x: 100, y: 80 }, { x: 740, y: 440 });
    await expect(page.getByTestId('chosen-area')).toContainText('640 × 360 pixels, from 100, 80');
    const bundle = await recordSynthetic(page, { seconds: 2, withTone: false, source: 'chosen' });

    const manifest = decodeManifest(await readFile(path.join(bundle, 'manifest.json'), 'utf8'));
    if (!manifest.ok) throw new Error('The manifest did not decode.');
    expect(manifest.value.project.recordingSessions[0]?.sources).toEqual([
      {
        kind: 'region',
        coordinateSpace: 'capture',
        region: { x: 100, y: 80, width: 640, height: 360 },
      },
    ]);
    expect(manifest.value.project.assets[0]).toMatchObject({
      kind: 'video',
      dimensions: { width: 640, height: 360 },
    });
  } finally {
    await launched.close();
  }
});
