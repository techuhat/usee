import { BrowserWindow, screen } from 'electron';

import { RECORDING_BAR_HASH, WINDOW_GROUND } from '@usee/contracts';

import type { DesktopEnvironment } from './desktop-environment';
import { rendererWebPreferences } from './main-window';

/** The bar's size, and its gap above the bottom of the work area, in DIPs. */
const BAR_WIDTH = 328;
const BAR_HEIGHT = 52;
const BAR_MARGIN = 32;

/**
 * The recording bar (ADR-014): the app's own page in a small window that
 * pauses, takes screenshots and stops the recording. Windows leaves it out of
 * every capture, usee's own included, and clicking it never takes the focus
 * from the app being recorded. It opens near the bottom of the display the
 * pointer is on, which is where the user's attention is as recording starts,
 * and it can be dragged anywhere.
 */
export function openRecordingBar(environment: DesktopEnvironment): BrowserWindow {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const bounds = {
    x: Math.round(workArea.x + (workArea.width - BAR_WIDTH) / 2),
    y: workArea.y + workArea.height - BAR_HEIGHT - BAR_MARGIN,
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
  };
  const window = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // Clicks reach the bar without activating it; Windows then keeps it off the taskbar.
    focusable: false,
    skipTaskbar: true,
    // Out of Alt+Tab.
    type: 'toolbar',
    alwaysOnTop: true,
    title: 'usee recording controls',
    backgroundColor: WINDOW_GROUND.dark,
    webPreferences: rendererWebPreferences(environment),
  });
  // Excluded from capture from the next composition on, so before it is ever shown.
  window.setContentProtection(true);
  window.setAlwaysOnTop(true, 'screen-saver');
  window.once('ready-to-show', () => {
    // Again once shown: the size given at creation is off on a display with another scale.
    window.setBounds(bounds);
    window.showInactive();
  });
  window.loadURL(`${environment.rendererEntryUrl}${RECORDING_BAR_HASH}`).catch(() => {
    // Without its page the bar is no use; the tray and the shortcut still stop the recording.
    if (!window.isDestroyed()) {
      window.close();
    }
  });
  return window;
}
