import {
  app,
  BrowserWindow,
  nativeTheme,
  type TitleBarOverlayOptions,
  type WebPreferences,
} from 'electron';

import { LOCALE_ARGUMENT, TITLE_BAR_HEIGHT, WINDOW_GROUND } from '@usee/contracts';

import { dateLocale, type DesktopEnvironment } from './desktop-environment';

/** Every app window's renderer: sandboxed and isolated, with only the preload's bridge. */
export function rendererWebPreferences(environment: DesktopEnvironment): WebPreferences {
  return {
    preload: environment.preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: false,
    additionalArguments: [`${LOCALE_ARGUMENT}${dateLocale(app.getSystemLocale())}`],
  };
}

/** Windows' caption buttons on `ground`, their symbols dark on the light one and light on any other. */
function captionButtons(ground: string): TitleBarOverlayOptions {
  return {
    color: ground,
    symbolColor: ground === WINDOW_GROUND.light ? '#141414' : '#f3f3f3',
    height: TITLE_BAR_HEIGHT,
  };
}

export function createMainWindow(
  environment: DesktopEnvironment,
  onLoadFailure: (cause: unknown) => void,
): BrowserWindow {
  const ground = nativeTheme.shouldUseDarkColors ? WINDOW_GROUND.dark : WINDOW_GROUND.light;
  const window = new BrowserWindow({
    // Room for the editor's picture beside its timeline; Windows shrinks it to fit smaller screens.
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'usee',
    ...(environment.windowIcon === undefined ? {} : { icon: environment.windowIcon }),
    backgroundColor: ground,
    // The page draws the title bar (shell/TopBar.tsx, editor/EditorView.tsx); Windows keeps
    // its own caption buttons, drawn over the page's top right corner.
    titleBarStyle: 'hidden',
    titleBarOverlay: captionButtons(ground),
    webPreferences: rendererWebPreferences(environment),
  });

  // The page names the title bar's colour in its theme-color, which changes with Windows'
  // theme and with the editor, whose room is always dark.
  window.webContents.on('did-change-theme-color', (_event, color) => {
    if (color !== null) {
      window.setTitleBarOverlay(captionButtons(color));
      window.setBackgroundColor(color);
    }
  });

  window.once('ready-to-show', () => window.show());
  window.loadURL(environment.rendererEntryUrl).catch(onLoadFailure);

  return window;
}
