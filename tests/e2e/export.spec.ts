import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test, type ElectronApplication, type Page } from '@playwright/test';

import type { DesktopBridge } from '@usee/contracts';

import { hostExecutable, launchDesktopApp } from './launch-app';
import { recordSynthetic } from './record';

// The development FFmpeg runtime `npm run build:ffmpeg` writes; an unpackaged
// build exports with it (apps/desktop/src/main/export-runtime-source.ts).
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

test.skip(
  !existsSync(hostExecutable) || !existsSync(ffmpegPath),
  'Export needs the native recorder host and the FFmpeg runtime (npm run build:ffmpeg).',
);

/** The native save dialog cannot be clicked in a test: main answers it with `filePath`. */
async function answerSaveDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: target });
  }, filePath);
}

/** Remembers the last request to keep the computer awake, for `pace` to ask after. */
async function watchAwake(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ powerSaveBlocker }) => {
    const start = powerSaveBlocker.start.bind(powerSaveBlocker);
    powerSaveBlocker.start = (type) => ((globalThis as { awakeId?: number }).awakeId = start(type));
  });
}

/** Whether Chromium may slow down the page that draws an export, and whether the computer may sleep. */
async function pace(
  app: ElectronApplication,
): Promise<{ throttled: boolean | undefined; awake: boolean }> {
  return app.evaluate(({ BrowserWindow, powerSaveBlocker }) => {
    const { awakeId } = globalThis as { awakeId?: number };
    return {
      throttled: BrowserWindow.getAllWindows()[0]?.webContents.getBackgroundThrottling(),
      awake: awakeId !== undefined && powerSaveBlocker.isStarted(awakeId),
    };
  });
}

async function projectDurationUs(page: Page): Promise<number> {
  return page.evaluate(() =>
    (window as unknown as { desktop: DesktopBridge }).desktop
      .getProject()
      .then((result) => (result.ok && result.value !== null ? result.value.durationUs : 0)),
  );
}

test('exports a recording to an MP4 that decodes cleanly, and cancels an export', async () => {
  test.setTimeout(240_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    await recordSynthetic(page, { seconds: 3, withTone: true });
    await page.getByRole('heading', { level: 2 }).click();

    await page.getByTestId('export-open').click();
    const panel = page.getByRole('dialog', { name: 'Export video' });
    // Startup verified and probed the runtime: export is offered.
    await expect(panel.getByTestId('export-start')).toBeEnabled({ timeout: 15_000 });
    await panel.getByTestId('export-preset').selectOption('mp4-h264-1080p30');

    const target = path.join(launched.dataDirectory, 'exported.mp4');
    await answerSaveDialog(launched.app, target);
    await watchAwake(launched.app);
    const started = Date.now();
    await panel.getByTestId('export-start').click();
    // For as long as it runs, whether or not anybody sees the window (export-pace.ts).
    await expect.poll(() => pace(launched.app)).toEqual({ throttled: false, awake: true });
    await expect(panel.getByText('Done')).toBeVisible({ timeout: 180_000 });
    const seconds = (Date.now() - started) / 1_000;
    expect(await pace(launched.app)).toEqual({ throttled: true, awake: false });
    test
      .info()
      .annotations.push({ type: 'export seconds (3 s at 1080p30)', description: `${seconds}` });

    // An MP4 that decodes without an error, as long as the project, H.264 High with AAC.
    const bytes = await readFile(target);
    expect(bytes.subarray(4, 12).toString('latin1')).toBe('ftypisom');
    const decoded = spawnSync(
      ffmpegPath,
      ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-i', target, '-f', 'null', '-'],
      { encoding: 'utf8' },
    );
    expect(decoded.status, decoded.stderr).toBe(0);
    const info = spawnSync(ffmpegPath, ['-hide_banner', '-nostdin', '-i', target], {
      encoding: 'utf8',
    }).stderr;
    expect(info).toMatch(/Video: h264 \(High\)[^\n]*1920x1080/);
    expect(info).toMatch(/Audio: aac/);
    const [, hours, minutes, secondsText] = /Duration: (\d+):(\d+):([\d.]+)/.exec(info) ?? [];
    const durationUs =
      (Number(hours) * 3_600 + Number(minutes) * 60 + Number(secondsText)) * 1_000_000;
    expect(Math.abs(durationUs - (await projectDurationUs(page)))).toBeLessThan(100_000);

    // A second export, canceled at once: it ends canceled and leaves no file.
    const canceled = path.join(launched.dataDirectory, 'canceled.mp4');
    await answerSaveDialog(launched.app, canceled);
    await panel.getByTestId('export-start').click();
    await panel.getByRole('button', { name: 'Cancel' }).first().click();
    await expect(panel.getByText('Canceled')).toBeVisible({ timeout: 60_000 });
    expect(existsSync(canceled)).toBe(false);
    expect(await pace(launched.app)).toEqual({ throttled: true, awake: false });
  } finally {
    await launched.close();
  }
});

test('exports a recording it can only seek through, trimmed at its start', async () => {
  test.setTimeout(120_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const bundle = await recordSynthetic(page, { seconds: 1, withTone: false });
    // Its index now runs "to the end of the file" (size 0). A video element
    // takes that, the export worker's own reader does not: it seeks instead.
    const originals = path.join(bundle, 'media', 'originals');
    const entries = await readdir(originals, { recursive: true });
    const recording = path.join(originals, entries.find((name) => name.endsWith('.mp4')) ?? '');
    const bytes = await readFile(recording);
    bytes.writeUInt32BE(0, bytes.lastIndexOf('moov') - 4);
    await writeFile(recording, bytes);
    // So the first frame is a seek away in a video just opened.
    const trimmed = await page.evaluate(async () => {
      const { desktop } = window as unknown as { desktop: DesktopBridge };
      const project = await desktop.getProject();
      const clip = project.ok ? project.value?.tracks[0]?.clips[0] : undefined;
      if (clip === undefined) return false;
      const command = { type: 'trim', clipId: clip.id, edge: 'start', deltaUs: 300_000 } as const;
      return (await desktop.editProject({ command })).ok;
    });
    expect(trimmed).toBe(true);

    await page.getByTestId('export-open').click();
    const panel = page.getByRole('dialog', { name: 'Export video' });
    await expect(panel.getByTestId('export-start')).toBeEnabled({ timeout: 15_000 });
    await panel.getByTestId('export-preset').selectOption('mp4-h264-1080p30');
    const target = path.join(launched.dataDirectory, 'sought.mp4');
    await answerSaveDialog(launched.app, target);
    await panel.getByTestId('export-start').click();
    await expect(panel.getByText(/^(Done|Failed)$/)).toBeVisible({ timeout: 90_000 });
    await expect(panel.getByText('Done')).toBeVisible();
    expect(existsSync(target)).toBe(true);
  } finally {
    await launched.close();
  }
});
