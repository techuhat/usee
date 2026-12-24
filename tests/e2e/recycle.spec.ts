import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

import { expect, test, type ElectronApplication } from '@playwright/test';

import { hostExecutable, launchDesktopApp } from './launch-app';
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

/**
 * The real Recycle Bin belongs to whoever runs the tests, so main gets a folder of the
 * test's own in its place. Moving a recording there fails while usee still has one of its
 * files open, and Windows would not move it then either.
 */
async function useOwnRecycleBin(app: ElectronApplication, bin: string): Promise<void> {
  await mkdir(bin, { recursive: true });
  await app.evaluate(({ shell }, folder) => {
    const files = process.getBuiltinModule('node:fs/promises');
    const paths = process.getBuiltinModule('node:path');
    shell.trashItem = (item) => files.rename(item, paths.join(folder, paths.basename(item)));
  }, bin);
}

test('a recording goes to the Recycle Bin once asked, and stays when kept or refused', async () => {
  test.setTimeout(150_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const bin = path.join(launched.dataDirectory, 'recycle-bin');
    await useOwnRecycleBin(launched.app, bin);
    const recent = page.getByTestId('project-list').getByRole('listitem');
    const home = page.getByRole('button', { name: 'Home' });

    const first = await recordSynthetic(page, { seconds: 2, withTone: false });
    await home.click();
    await expect(recent).toHaveCount(1);

    // The second take is watched and at once thrown away, by keyboard: nothing of it is
    // still open when it goes, and the keyboard goes on from the take now in its place.
    const second = await recordSynthetic(page, { seconds: 2, withTone: true });
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect
      .poll(() =>
        page
          .getByTestId('preview-video')
          .evaluate((element: HTMLVideoElement) => element.currentTime),
      )
      .toBeGreaterThan(0.3);
    await home.click();
    await expect(recent).toHaveCount(2);
    await recent
      .first()
      .getByRole('button', { name: /^Delete / })
      .press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(recent).toHaveCount(1, { timeout: 15_000 });
    expect(existsSync(second)).toBe(false);
    expect((await readdir(path.join(bin, path.basename(second)))).sort()).toContain(
      'manifest.json',
    );
    expect(existsSync(first)).toBe(true);
    await expect(recent.first().getByRole('button', { name: /^Open / })).toBeFocused();

    // Asked and kept, by Escape and by button: it stays, and so does the keyboard's place.
    const remove = recent.first().getByRole('button', { name: /^Delete / });
    const question = recent.first().getByRole('group', { name: /^Move .+ to the Recycle Bin\?$/ });
    const keep = question.getByRole('button', { name: 'Keep' });
    await remove.click();
    await expect(keep).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(remove).toBeFocused();
    await remove.click();
    await keep.click();
    await expect(question).toHaveCount(0);
    await expect(remove).toBeFocused();
    expect(existsSync(first)).toBe(true);

    // Windows does not take it: the reason stands under that recording, which stays.
    await launched.app.evaluate(({ shell }) => {
      shell.trashItem = () => Promise.reject(new Error('Operation was aborted'));
    });
    await remove.click();
    await question.getByRole('button', { name: 'Delete' }).click();
    await expect(recent.first().getByRole('alert')).toContainText('could not move this');
    await expect(remove).toBeFocused();
    expect(existsSync(first)).toBe(true);

    // The last one, from the page of all recordings, which then says how to make another.
    await useOwnRecycleBin(launched.app, bin);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Recordings' })
      .click();
    await remove.click();
    await question.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('heading', { name: 'Nothing recorded yet' })).toBeVisible();
    await expect(page.getByRole('status')).toHaveText(/^Recording .+ is in the Recycle Bin\.$/);
    expect(existsSync(first)).toBe(false);
    expect(await readdir(bin)).toHaveLength(2);
  } finally {
    await launched.close();
  }
});

test('a recording being exported stays until its export has ended', async () => {
  test.skip(!existsSync(ffmpegPath), 'Export needs the FFmpeg runtime (npm run build:ffmpeg).');
  test.setTimeout(150_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const bin = path.join(launched.dataDirectory, 'recycle-bin');
    await useOwnRecycleBin(launched.app, bin);
    const bundle = await recordSynthetic(page, { seconds: 4, withTone: true });
    await launched.app.evaluate(
      ({ dialog }, filePath) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
      },
      path.join(launched.dataDirectory, 'export.mp4'),
    );
    await page.getByTestId('export-open').click();
    const panel = page.getByRole('dialog', { name: 'Export video' });
    await expect(panel.getByTestId('export-start')).toBeEnabled({ timeout: 15_000 });
    await panel.getByTestId('export-start').click();
    await expect(panel.getByText('Rendering')).toBeVisible({ timeout: 30_000 });
    await panel.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Home' }).click();

    const recording = page.getByTestId('project-list').getByRole('listitem');
    const deleteIt = async () => {
      await recording.getByRole('button', { name: /^Delete / }).click();
      await recording.getByRole('group').getByRole('button', { name: 'Delete' }).click();
    };
    await deleteIt();
    await expect(recording.getByRole('alert')).toContainText('still using this recording');
    expect(existsSync(bundle)).toBe(true);

    // Canceled, the export lets go of the recording.
    const queue = async () => {
      const result = await page.evaluate(() => window.desktop.getExportQueue());
      return result.ok ? result.value.jobs[0]?.job : undefined;
    };
    const job = await queue();
    if (job === undefined) throw new Error('The export is not in the queue.');
    await page.evaluate((renderJobId) => window.desktop.cancelExport({ renderJobId }), job.id);
    await expect.poll(async () => (await queue())?.state, { timeout: 30_000 }).toBe('canceled');
    await deleteIt();
    await expect(recording).toHaveCount(0);
    expect(existsSync(bundle)).toBe(false);
    expect(await readdir(bin)).toEqual([path.basename(bundle)]);
  } finally {
    await launched.close();
  }
});
