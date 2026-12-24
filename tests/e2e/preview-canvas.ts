import { expect, type Page } from '@playwright/test';

/** What the preview canvas says it shows, in microseconds of the recording. */
export interface PreviewMoment {
  /** The moment its cursor, clicks and camera are drawn for. */
  readonly sourceUs: number;
  /** From when to when its picture is on the recorded screen. */
  readonly frameUs: number;
  readonly frameEndUs: number;
}

export function previewMoment(page: Page): Promise<PreviewMoment> {
  return page.getByTestId('preview-canvas').evaluate((canvas) => ({
    sourceUs: Number(canvas.dataset['sourceUs']),
    frameUs: Number(canvas.dataset['frameUs']),
    frameEndUs: Number(canvas.dataset['frameEndUs']),
  }));
}

/** Waits until the paused preview shows `timeUs`, over the picture on the screen then. */
export async function expectPreviewAt(page: Page, timeUs: number): Promise<void> {
  await expect
    .poll(async () => {
      const { sourceUs, frameUs, frameEndUs } = await previewMoment(page);
      // Half a millisecond on: the picture's times are rounded to the file's steps.
      return sourceUs === timeUs && frameUs <= timeUs + 500 && timeUs + 500 < frameEndUs;
    })
    .toBe(true);
}
