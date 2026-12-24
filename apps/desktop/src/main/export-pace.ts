export interface ExportPaceOptions {
  /** Whether Chromium may slow the window's page down while nobody sees it. */
  readonly throttlePage: (allowed: boolean) => void;
  /** Keeps the computer from going to sleep until the function it returns is called. */
  readonly stayAwake: () => () => void;
}

export interface ExportPace {
  /** An export starts to be worked on, or ends in whatever way. */
  exporting(running: boolean): void;
  recording(running: boolean): void;
}

/**
 * Keeps an export going at its speed while the user does something else.
 *
 * The window's page draws its pictures, and Chromium gives a page nobody sees
 * Windows' lowest priority: with the window minimized or covered, an export
 * took several times as long next to a busy app (docs/performance-budget.md).
 * A recording comes first, so an export gives way while one runs. The computer
 * stays awake until the export is done; its display may turn off.
 */
export function createExportPace({ throttlePage, stayAwake }: ExportPaceOptions): ExportPace {
  let exporting = false;
  let recording = false;
  let throttled = true;
  let letSleep: (() => void) | undefined;

  /** Only when it changes: Electron counts a hidden page as shown again at every call. */
  const setThrottled = (allowed: boolean) => {
    if (allowed !== throttled) {
      throttled = allowed;
      throttlePage(allowed);
    }
  };

  return {
    exporting(running) {
      exporting = running;
      setThrottled(!exporting || recording);
      letSleep?.();
      letSleep = running ? stayAwake() : undefined;
    },
    recording(running) {
      recording = running;
      setThrottled(!exporting || recording);
    },
  };
}
