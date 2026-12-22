import { expect, type Page } from '@playwright/test';

/**
 * Windows draws the window's caption buttons over the right end of the app's
 * own title bar, where a control could be seen in no test picture and clicked
 * by no one. Every title bar on the page keeps its controls clear of them.
 */
export async function expectClearOfCaptionButtons(page: Page): Promise<void> {
  const bar = await page.evaluate(() => {
    const { windowControlsOverlay } = navigator as unknown as {
      windowControlsOverlay: { visible: boolean; getTitlebarAreaRect(): DOMRect };
    };
    const free = windowControlsOverlay.getTitlebarAreaRect();
    return {
      drawn: windowControlsOverlay.visible && free.right < window.innerWidth,
      height: free.height,
      covered: [...document.querySelectorAll('.title-bar button')]
        .filter((button) => button.getBoundingClientRect().right > free.right)
        .map((button) => button.textContent),
    };
  });
  expect(bar).toEqual({ drawn: true, height: 48, covered: [] });
}
