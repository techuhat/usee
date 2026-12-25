import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test, type ElectronApplication } from '@playwright/test';

import type { DesktopBridge } from '@usee/contracts';

import { hostExecutable, launchDesktopApp } from './launch-app';

test.skip(!existsSync(hostExecutable), 'The native recorder host has not been built.');

/**
 * The main window's state, the recording bar's and whether the stop shortcut
 * is held, as main sees them. "Excluded" is left out of every capture.
 */
function controls(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, globalShortcut }) => {
    const windows = BrowserWindow.getAllWindows();
    const main = windows.find((window) => !window.webContents.getURL().endsWith('#recording-bar'));
    const bar = windows.find((window) => window.webContents.getURL().endsWith('#recording-bar'));
    return {
      minimized: main?.isMinimized() ?? false,
      excluded: main?.isContentProtected() ?? false,
      shortcut: globalShortcut.isRegistered('CommandOrControl+Shift+F10'),
      bar:
        bar === undefined
          ? null
          : {
              visible: bar.isVisible(),
              focusable: bar.isFocusable(),
              excluded: bar.isContentProtected(),
              onTop: bar.isAlwaysOnTop(),
            },
    };
  });
}

test('a recording gets out of the way and out of the picture, its bar controls it, and the window comes back with the editor', async () => {
  test.setTimeout(120_000);
  const launched = await launchDesktopApp({ hideWhileRecording: true });
  try {
    const page = await launched.app.firstWindow();
    const screen = page.getByLabel('Screen');
    await expect(screen.locator('option[value="synthetic-0"]')).toHaveCount(1);
    await screen.selectOption('synthetic-0');
    expect(await controls(launched.app)).toEqual({
      minimized: false,
      excluded: false,
      shortcut: false,
      bar: null,
    });

    await page.getByRole('button', { name: 'Start recording' }).click();
    // After the countdown: the window is out of the way and out of the recording, the
    // shortcut stops it from any app, and the bar is in front without taking the focus.
    await expect
      .poll(() => controls(launched.app), { timeout: 20_000 })
      .toEqual({
        minimized: true,
        excluded: true,
        shortcut: true,
        bar: { visible: true, focusable: false, excluded: true, onTop: true },
      });
    const bar = launched.app.windows().find((window) => window.url().endsWith('#recording-bar'));
    if (bar === undefined) throw new Error('The recording bar has no page.');
    const readout = bar.getByTestId('recording-bar-readout');
    await expect(readout).toContainText(/\d:\d\d/);
    // Its light blinks with the seconds. An animation would have Windows draw the
    // screen, and the recording take it, sixty times a second for nothing (ADR-020).
    await expect(bar.locator('.live-dot.dim')).toHaveCount(1);
    await expect(bar.locator('.live-dot:not(.dim)')).toHaveCount(1);
    for (const shown of [bar, page]) {
      const endless = await shown.evaluate(
        () =>
          document
            .getAnimations()
            .filter(({ effect }) => effect?.getComputedTiming().iterations === Infinity).length,
      );
      expect(endless).toBe(0);
    }

    // Paused, the time stands still, here and in the window.
    await bar.getByRole('button', { name: 'Pause recording' }).click();
    await expect(readout).toContainText('Paused');
    await expect(page.getByTestId('recording-status')).toContainText('Paused');
    const held = await readout.textContent();
    await page.waitForTimeout(1_200);
    await expect(readout).toHaveText(held ?? '');

    await bar.getByRole('button', { name: 'Take a screenshot' }).click();
    await expect(readout).toContainText('Screenshot saved');
    await expect(readdir(path.join(launched.dataDirectory, 'screenshots'))).resolves.toEqual([
      expect.stringMatching(/^usee screenshot .+\.png$/),
    ]);
    await bar.getByRole('button', { name: 'Resume recording' }).click();
    await expect(bar.getByRole('button', { name: 'Pause recording' })).toBeEnabled();
    await page.waitForTimeout(1_000);

    await bar.getByRole('button', { name: 'Stop recording' }).click();
    await expect
      .poll(() => controls(launched.app), { timeout: 60_000 })
      .toEqual({
        minimized: false,
        excluded: false,
        shortcut: false,
        bar: null,
      });
    await expect(page.getByRole('heading', { level: 2, name: /^Recording / })).toBeVisible({
      timeout: 60_000,
    });

    // The log has each phase once, however often the recording told its progress.
    const log = await readFile(path.join(launched.dataDirectory, 'logs', 'main.ndjson'), 'utf8');
    expect(log.match(/recording\.state\.\w+/g)).toEqual([
      'recording.state.preparing',
      'recording.state.recording',
      'recording.state.finalizing',
      'recording.state.completed',
    ]);
  } finally {
    await launched.close();
  }
});

test('counts down before a recording, and Escape stops the count', async () => {
  test.setTimeout(120_000);
  const launched = await launchDesktopApp();
  try {
    const page = await launched.app.firstWindow();
    const screen = page.getByLabel('Screen');
    await expect(screen.locator('option[value="synthetic-0"]')).toHaveCount(1);
    await screen.selectOption('synthetic-0');
    const phase = () =>
      page.evaluate(() =>
        (window as unknown as { desktop: DesktopBridge }).desktop
          .getRecordingState()
          .then((result) => (result.ok ? result.value.phase : 'unknown')),
      );

    const start = page.getByRole('button', { name: 'Start recording' });
    const countdown = page.getByTestId('countdown');
    await start.click();
    await expect(countdown).toContainText('3');
    await page.keyboard.press('Escape');
    await expect(countdown).toBeHidden();
    // The count was the user's to stop: nothing records once it would have ended.
    await page.waitForTimeout(3_500);
    expect(await phase()).toBe('idle');

    await start.click();
    await expect(countdown).toContainText('3');
    expect(await phase()).toBe('idle');
    await expect(page.getByTestId('recording-status')).toContainText('Recording', {
      timeout: 15_000,
    });
    await expect(countdown).toBeHidden();
    await page.getByRole('button', { name: 'Stop recording' }).click();
    await expect(page.getByRole('heading', { level: 2, name: /^Recording / })).toBeVisible({
      timeout: 60_000,
    });
  } finally {
    await launched.close();
  }
});
