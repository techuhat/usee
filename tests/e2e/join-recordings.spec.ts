import { existsSync } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { decodeManifest } from '@usee/project-format';

import { hostExecutable, launchDesktopApp } from './launch-app';
import { expectPreviewAt } from './preview-canvas';
import { recordSynthetic } from './record';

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

test.skip(!existsSync(hostExecutable), 'The native recorder host has not been built.');

async function projectAt(bundle: string) {
  const manifest = decodeManifest(await readFile(path.join(bundle, 'manifest.json'), 'utf8'));
  if (!manifest.ok) throw new Error('The manifest did not decode.');
  return manifest.value.project;
}

/** The preview's shape, and its colour at its left edge and in its middle. */
async function previewLooks(page: Page) {
  return page.getByTestId('preview-canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const context = new OffscreenCanvas(width, height).getContext('2d');
    context?.drawImage(canvas, 0, 0);
    const at = (x: number) =>
      Array.from(context?.getImageData(x, height / 2, 1, 1).data.subarray(0, 3) ?? []).join(' ');
    return { shape: width / height, edge: at(8), middle: at(width / 2) };
  });
}

/** How loud an exported video is, and its colour at its left edge, before and after `joinS`. */
async function exportedLooks(page: Page, file: string, joinS: number) {
  const base64 = (await readFile(file)).toString('base64');
  return page.evaluate(
    async ({ base64, joinS }) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const video = document.createElement('video');
      video.muted = true;
      video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
      document.body.append(video);
      const sound = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.buffer);
      const samples = sound.getChannelData(0);
      const looksAt = async (timeS: number) => {
        await new Promise((resolve) => {
          video.requestVideoFrameCallback(resolve);
          video.currentTime = timeS;
        });
        const { videoWidth: width, videoHeight: height } = video;
        const context = new OffscreenCanvas(width, height).getContext('2d');
        context?.drawImage(video, 0, 0);
        const heard = samples.slice((timeS - 0.2) * 48_000, (timeS + 0.2) * 48_000);
        return {
          size: `${width}x${height}`,
          edge: Array.from(context?.getImageData(8, height / 2, 1, 1).data.subarray(0, 3) ?? []),
          loud: Math.max(...heard.map(Math.abs)) > 0.05,
        };
      };
      const looks = { before: await looksAt(joinS - 0.5), after: await looksAt(joinS + 0.5) };
      video.remove();
      return { ...looks, durationS: sound.duration };
    },
    { base64, joinS },
  );
}

test('a recording goes after another as it was cut, whole on the first one’s canvas', async () => {
  test.setTimeout(240_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const clips = page.getByTestId('timeline-clip');
    const recordings = page.getByTestId('project-list').getByRole('listitem');
    const expectSaved = () =>
      expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 10_000 });

    // A silent recording of the display; then one of a window, with sound, cut to its second half.
    const first = await recordSynthetic(page, { seconds: 2, withTone: false });
    await page.getByRole('button', { name: 'Home' }).click();
    const second = await recordSynthetic(page, { seconds: 3, withTone: true, source: 'window' });
    await clips.first().click();
    await page.getByRole('button', { name: 'Split' }).click();
    await expect(clips).toHaveCount(2);
    await clips.first().click();
    await page.getByRole('button', { name: 'Delete clip' }).click();
    await expect(clips).toHaveCount(1);
    await expectSaved();
    await page.getByRole('button', { name: 'Home' }).click();
    await expect(recordings).toHaveCount(2);
    const other = await readFile(path.join(second, 'manifest.json'), 'utf8');
    const cut = (await projectAt(second)).timeline.tracks[0]?.clips[0];
    expect(cut?.sourceRange.startUs).toBeGreaterThan(1_000_000);

    // The display's lists the window's, not itself. The keyboard comes back to the button.
    await recordings
      .nth(1)
      .getByRole('button', { name: /^Open / })
      .click();
    await expect(clips).toHaveCount(1);
    const joinUs = (await projectAt(first)).timeline.tracks[0]?.clips[0]?.sourceRange.durationUs;
    const add = page.getByRole('button', { name: 'Add recording' });
    const list = page.getByRole('dialog', { name: 'Add a recording after the end' });
    const covered = page.getByText('The recording covers the whole canvas.');
    await expect(covered).toBeVisible();
    await add.click();
    await expect(list.getByRole('button')).toHaveCount(1);
    await expect(list).toHaveCSS('app-region', 'no-drag'); // or it would move the window
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(add).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(list.getByRole('button')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(clips).toHaveCount(2);
    await expect(list).toBeHidden();
    await expect(add).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: 'added after the end' })).toHaveCount(
      1,
    );
    await expect(clips.nth(1).getByTestId('clip-filmstrip')).toBeVisible({ timeout: 15_000 });

    // The playhead is at the join: the window's first picture, with bands at its sides.
    await expectPreviewAt(page, cut?.sourceRange.startUs ?? 0);
    const joined = await previewLooks(page);
    expect(joined.shape).toBeCloseTo(1280 / 720, 1);
    expect(joined.edge).not.toBe(joined.middle);
    const { background } = (await projectAt(first)).settings.canvas;
    const color = background.kind === 'solid' ? background.color : '';
    const [red, green, blue] = [1, 3, 5].map((from) => parseInt(color.slice(from, from + 2), 16));
    expect(joined.edge).toBe(`${red} ${green} ${blue}`);
    await expect(covered).toHaveCount(0);

    // Played from before the join, the preview goes on into the window's recording.
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(async () => (await previewLooks(page)).edge).not.toBe(joined.edge);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({
      timeout: 20_000,
    });
    expect((await previewLooks(page)).edge).toBe(joined.edge);

    // One step back and forth, and saved. The other recording is as it was.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(clips).toHaveCount(1);
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(clips).toHaveCount(2);
    await expectSaved();
    const project = await projectAt(first);
    expect(project.timeline.tracks).toHaveLength(1);
    expect(project.timeline.tracks[0]?.clips[1]).toMatchObject({
      timelineStartUs: joinUs,
      sourceRange: cut?.sourceRange,
    });
    expect(project.recordingSessions).toHaveLength(2);
    expect(await readFile(path.join(second, 'manifest.json'), 'utf8')).toBe(other);
    // The recording is in both folders and once on the disk.
    const media = project.assets.filter((asset) => asset.kind === 'video')[1]?.relativePath ?? '';
    expect((await stat(path.join(first, media))).nlink).toBe(2);

    if (existsSync(ffmpegPath)) {
      const target = path.join(launched.dataDirectory, 'joined.mp4');
      await launched.app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
      }, target);
      await page.getByTestId('export-open').click();
      const panel = page.getByRole('dialog', { name: 'Export video' });
      await expect(panel.getByTestId('export-start')).toBeEnabled({ timeout: 15_000 });
      await panel.getByTestId('export-preset').selectOption('mp4-h264-1080p30');
      await panel.getByTestId('export-start').click();
      await expect(panel.getByText('Done')).toBeVisible({ timeout: 120_000 });
      const joinS = (joinUs ?? 0) / 1_000_000;
      const video = await exportedLooks(page, target, joinS);
      expect(video.before).toMatchObject({ size: '1920x1080', loud: false });
      expect(video.after).toMatchObject({ size: '1920x1080', loud: true });
      [red, green, blue].forEach((level = 0, channel) => {
        expect(Math.abs((video.after.edge[channel] ?? 0) - level)).toBeLessThanOrEqual(3);
      });
      expect(video.before.edge).not.toEqual(video.after.edge);
      const lengthS = joinS + (cut?.sourceRange.durationUs ?? 0) / 1_000_000;
      expect(Math.abs(video.durationS - lengthS)).toBeLessThan(0.1);
    }

    // It needs nothing of the other recording: with that one gone, it opens and shows as before.
    await page.getByRole('button', { name: 'Home' }).click();
    await rm(second, { recursive: true });
    await recordings
      .getByRole('button', { name: `Open ${path.basename(first, '.screenproj')}` })
      .click();
    await expect(clips).toHaveCount(2);
    await clips.nth(1).click();
    await expect.poll(async () => (await previewLooks(page)).edge).toBe(joined.edge);
  } finally {
    await launched.close();
  }
});
