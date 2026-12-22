import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';

import type { DesktopBridge } from '@usee/contracts';
import { decodeManifest } from '@usee/project-format';

import { hostExecutable, launchDesktopApp } from './launch-app';
import { recordSynthetic } from './record';

test.skip(!existsSync(hostExecutable), 'The native recorder host has not been built.');

const ffmpegPath = path.resolve(
  __dirname,
  '..',
  '..',
  'build',
  'ffmpeg',
  'resources',
  'ffmpeg',
  'ffmpeg.exe',
);

/**
 * Presses "Choose image" and picks `files`, none for Cancel. The native dialog
 * cannot be clicked in a test: main answers it.
 */
async function chooseImage(
  app: ElectronApplication,
  page: Page,
  files: readonly string[],
): Promise<void> {
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = () =>
      Promise.resolve({ canceled: filePaths.length === 0, filePaths: [...filePaths] });
  }, files);
  await page.getByRole('button', { name: 'Choose image' }).click();
}

/** Moves a slider up. Held down, the key repeats: one change, as one drag is. */
async function nudge(page: Page, name: string, steps: number): Promise<void> {
  await page.getByTestId('canvas-panel').getByRole('slider', { name }).focus();
  for (let step = 0; step < steps; step += 1) {
    await page.keyboard.down('ArrowRight');
  }
  await page.keyboard.up('ArrowRight');
}

/**
 * A square picture as Chromium writes it: red on the left and green on the
 * right, between a white band above and a blue one below that a 16:9 canvas
 * crops away.
 */
async function picture(page: Page, type: string): Promise<Buffer> {
  const base64 = await page.evaluate((mimeType) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 1000;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('No canvas.');
    for (const [color, x, y, width, height] of [
      ['#e01818', 0, 0, 500, 1000],
      ['#18c028', 500, 0, 500, 1000],
      ['#ffffff', 0, 0, 1000, 200],
      ['#1828e0', 0, 800, 1000, 200],
    ] as const) {
      context.fillStyle = color;
      context.fillRect(x, y, width, height);
    }
    return canvas.toDataURL(mimeType, 0.95).split(',')[1] ?? '';
  }, type);
  return Buffer.from(base64, 'base64');
}

/** A JPEG whose metadata says to turn it a quarter clockwise, as a phone's does. */
function turned(jpeg: Buffer): Buffer {
  const orientation = Buffer.from(
    'ffe10022' + '457869660000' + '4d4d002a00000008' + '0001011200030000000100060000' + '00000000',
    'hex',
  );
  return Buffer.concat([jpeg.subarray(0, 2), orientation, jpeg.subarray(2)]);
}

/** Along the top of a canvas: the left corner, either side of the middle, and the right corner. */
const TOP = [
  [0, 0],
  [0.49, 0.03],
  [0.51, 0.03],
  [1, 0],
] as const;

/**
 * What a canvas or a video shows at points given as fractions of it, named by
 * what colour that is.
 */
async function coloursAt(shown: Locator, points: readonly (readonly [number, number])[]) {
  const pixels = await shown.evaluate((element: HTMLCanvasElement | HTMLVideoElement, places) => {
    const isVideo = element instanceof HTMLVideoElement;
    const width = isVideo ? element.videoWidth : element.width;
    const height = isVideo ? element.videoHeight : element.height;
    const context = new OffscreenCanvas(width, height).getContext('2d');
    context?.drawImage(element, 0, 0);
    return places.map(([x, y]) =>
      Array.from(
        context?.getImageData(Math.round(x * (width - 1)), Math.round(y * (height - 1)), 1, 1)
          .data ?? [],
      ),
    );
  }, points);
  return pixels.map(([red = 0, green = 0, blue = 0]) => {
    if (red > 200 && green < 60 && blue < 60) return 'red';
    if (red < 60 && green > 170 && blue < 70) return 'green';
    if (red > 60 && green > 60 && blue < 60) return 'mixed';
    return `rgb(${red}, ${green}, ${blue})`;
  });
}

test('puts a picture behind the recording, sharp or blurred, and keeps it in the project', async () => {
  test.setTimeout(120_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const bundle = await recordSynthetic(page, { seconds: 2, withTone: false });
    await page.getByRole('tab', { name: 'Canvas' }).click();
    const panel = page.getByTestId('canvas-panel');
    const preview = page.getByTestId('preview-canvas');
    // Room around the recording, for the background to show in; until then the panel says so.
    const covered = panel.getByText('The recording covers the whole canvas.');
    await expect(covered).toBeVisible();
    await nudge(page, 'Padding', 20);
    await expect(covered).toHaveCount(0);
    const file = (name: string) => path.join(launched.dataDirectory, name);

    // Nothing chosen changes nothing, and what is no picture is refused.
    await chooseImage(launched.app, page, []);
    await writeFile(file('notes.png'), 'not a picture');
    await chooseImage(launched.app, page, [file('notes.png')]);
    await expect(page.getByRole('alert')).toContainText('not a PNG, JPEG or WebP picture');
    await expect(panel.getByRole('radio', { name: 'Black', exact: true })).toBeChecked();
    await expect(panel.getByRole('radio', { name: /^Image/ })).toHaveCount(0);

    // A picture covers the canvas, centred, its overflow above and below cropped.
    await writeFile(file('beach.webp'), await picture(page, 'image/webp'));
    await chooseImage(launched.app, page, [file('beach.webp')]);
    const first = panel.getByRole('radio', { name: 'Image 1', exact: true });
    await expect(first).toBeChecked();
    await expect.poll(() => coloursAt(preview, TOP)).toEqual(['red', 'red', 'green', 'green']);

    // Blurred, its colours mix where they meet, and its edges stay as bright.
    await nudge(page, 'Backdrop blur', 10);
    await expect.poll(() => coloursAt(preview, TOP)).toEqual(['red', 'mixed', 'mixed', 'green']);

    // One undo takes the blur back, the next the picture, which the project keeps.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => coloursAt(preview, TOP)).toEqual(['red', 'red', 'green', 'green']);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(panel.getByRole('radio', { name: 'Black', exact: true })).toBeChecked();
    await expect.poll(() => coloursAt(preview, [[0, 0]])).toEqual(['rgb(16, 16, 16)']);
    // Put back at another size, it is loaded and drawn anew.
    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1200, 720);
    });
    await first.click();
    await expect.poll(() => coloursAt(preview, TOP)).toEqual(['red', 'red', 'green', 'green']);

    // A photo taken upright shows upright: what was its left is now its top.
    await writeFile(file('phone.jpg'), turned(await picture(page, 'image/jpeg')));
    await chooseImage(launched.app, page, [file('phone.jpg')]);
    await expect(panel.getByRole('radio', { name: 'Image 2', exact: true })).toBeChecked();
    const upright = [
      [0.4, 0],
      [0.6, 0.03],
      [0.4, 1],
      [0.6, 0.97],
    ] as const;
    await expect.poll(() => coloursAt(preview, upright)).toEqual(['red', 'red', 'green', 'green']);

    // The project holds copies of its own, and nothing of what the files were called.
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });
    const saved = await readFile(path.join(bundle, 'manifest.json'), 'utf8');
    expect(saved).not.toMatch(/beach|phone/);
    const manifest = decodeManifest(saved);
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) return;
    const images = manifest.value.project.assets.filter((asset) => asset.kind === 'image');
    expect(images.map((image) => path.extname(image.relativePath))).toEqual(['.webp', '.jpg']);
    expect(manifest.value.project.settings.canvas.background).toEqual({
      kind: 'image',
      assetId: images[1]?.id,
    });
    const folder = path.join(bundle, 'media', 'originals', 'images');
    expect(await readdir(folder)).toHaveLength(2);

    // Opened again, it is still there.
    const reopen = async () => {
      await page.getByRole('button', { name: 'Home' }).click();
      await page.getByRole('button', { name: 'Open' }).first().click();
    };
    await reopen();
    await expect.poll(() => coloursAt(preview, upright)).toEqual(['red', 'red', 'green', 'green']);

    // A project may come from someone else: a small file that claims to be huge is never served.
    await page.getByRole('button', { name: 'Home' }).click();
    const huge = Buffer.from(await picture(page, 'image/png'));
    huge.writeUInt32BE(60_000, 16);
    huge.writeUInt32BE(60_000, 20);
    await writeFile(path.join(bundle, ...(images[1]?.relativePath.split('/') ?? [])), huge);
    await page.getByRole('button', { name: 'Open' }).first().click();
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await expect(panel.getByRole('alert')).toContainText('could not load this image');
    await expect.poll(() => coloursAt(preview, [[0, 0]])).toEqual(['rgb(16, 16, 16)']);
    const statuses = await page.evaluate(async () => {
      const project = await (window as unknown as { desktop: DesktopBridge }).desktop.getProject();
      const served = project.ok ? (project.value?.images ?? []) : [];
      return Promise.all(served.map(async ({ mediaUrl }) => (await fetch(mediaUrl)).status));
    });
    expect(statuses).toEqual([200, 404]);
  } finally {
    await launched.close();
  }
});

test('exports the picture behind the recording as the preview shows it, or not at all', async () => {
  test.skip(!existsSync(ffmpegPath), 'Export needs the FFmpeg runtime (npm run build:ffmpeg).');
  test.setTimeout(240_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const bundle = await recordSynthetic(page, { seconds: 1, withTone: false });
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await nudge(page, 'Padding', 20);
    const file = (name: string) => path.join(launched.dataDirectory, name);
    await writeFile(file('beach.png'), await picture(page, 'image/png'));
    await chooseImage(launched.app, page, [file('beach.png')]);
    await nudge(page, 'Backdrop blur', 10);
    const blurred = ['red', 'mixed', 'mixed', 'green'];
    await expect.poll(() => coloursAt(page.getByTestId('preview-canvas'), TOP)).toEqual(blurred);

    await page.getByTestId('export-open').click();
    const panel = page.getByRole('dialog', { name: 'Export video' });
    await expect(panel.getByTestId('export-start')).toBeEnabled({ timeout: 15_000 });
    await panel.getByTestId('export-preset').selectOption('mp4-h264-1080p30');
    const exportTo = async (target: string) => {
      await launched.app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
      }, target);
      await panel.getByTestId('export-start').click();
    };
    await exportTo(file('exported.mp4'));
    await expect(panel.getByText('Done')).toBeVisible({ timeout: 180_000 });

    // The finished video shows what the preview does.
    await page.evaluate(
      (base64) => {
        const video = document.createElement('video');
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        video.preload = 'auto';
        video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
        video.dataset['testid'] = 'exported';
        document.body.append(video);
      },
      (await readFile(file('exported.mp4'))).toString('base64'),
    );
    const exported = page.getByTestId('exported');
    await expect.poll(() => coloursAt(exported, TOP), { timeout: 30_000 }).toEqual(blurred);

    // Damaged since: the export stops, rather than show something else there.
    const folder = path.join(bundle, 'media', 'originals', 'images');
    const [copy = ''] = await readdir(folder);
    await writeFile(path.join(folder, copy), 'not a picture');
    await exportTo(file('damaged.mp4'));
    await expect(panel.getByText('Failed')).toBeVisible({ timeout: 60_000 });
    expect(existsSync(file('damaged.mp4'))).toBe(false);
  } finally {
    await launched.close();
  }
});
