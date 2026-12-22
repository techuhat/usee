import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';

import type {
  ExportJobStatusDto,
  ExportQueueViewDto,
  ExportRuntimeStatusDto,
} from '@usee/contracts';

import { messageFor } from '../messages';
import type { SettingsStore } from '../settings/settings-store';
import { EXPORT_QUALITIES, type ExportPresetId } from './export-qualities';
import { Icon, Row, Select, type Option } from './ui';

const QUALITIES: readonly Option<ExportPresetId>[] = EXPORT_QUALITIES.map(({ id, label }) => ({
  value: id,
  label,
}));

const JOB_LABELS: Readonly<Record<ExportJobStatusDto['job']['state'], string>> = {
  queued: 'Queued',
  preparing: 'Preparing',
  rendering: 'Rendering',
  validating: 'Checking video',
  publishing: 'Saving video',
  succeeded: 'Done',
  canceled: 'Canceled',
  failed: 'Failed',
};

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function isActive({ job }: ExportJobStatusDto): boolean {
  return !['succeeded', 'canceled', 'failed'].includes(job.state);
}

function upsert(jobs: readonly ExportJobStatusDto[], update: ExportJobStatusDto) {
  return [update, ...jobs.filter(({ job }) => job.id !== update.job.id)].sort(
    (first, second) => second.job.createdAtUs - first.job.createdAtUs,
  );
}

/** The export queue and its controls; the quality chosen is remembered in the settings. */
export function ExportPanel({ settings }: { readonly settings: SettingsStore }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ExportQueueViewDto | null>(null);
  const presetId: ExportPresetId = useStore(
    settings,
    (state) => state.settings?.export.presetId ?? 'mp4-h264-1080p30',
  );
  const setPresetId = (id: ExportPresetId) =>
    void settings.getState().update({ export: { presetId: id } });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updates = useRef(new Map<string, ExportJobStatusDto>());
  const openButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const unsubscribe = window.desktop.onExportQueueChanged((update) => {
      updates.current.set(update.job.id, update);
      setView((current) =>
        current === null ? current : { ...current, jobs: upsert(current.jobs, update) },
      );
    });
    void window.desktop.getExportQueue().then((result) => {
      if (!result.ok) {
        setError(messageFor(result.error.userMessageKey));
        return;
      }
      setView({
        ...result.value,
        jobs: [...result.value.jobs, ...updates.current.values()].reduce<ExportJobStatusDto[]>(
          (jobs, update) => upsert(jobs, update),
          [],
        ),
      });
    });
    return unsubscribe;
  }, []);

  const enqueue = async () => {
    setBusy(true);
    setError(null);
    const result = await window.desktop.queueExport({ presetId });
    if (result.ok) {
      if (result.value !== null) {
        const update = result.value;
        updates.current.set(update.job.id, update);
        setView((current) =>
          current === null ? current : { ...current, jobs: upsert(current.jobs, update) },
        );
      }
    } else {
      setError(messageFor(result.error.userMessageKey));
    }
    setBusy(false);
  };

  const cancel = async (renderJobId: ExportJobStatusDto['job']['id']) => {
    const result = await window.desktop.cancelExport({ renderJobId });
    if (!result.ok) {
      setError(messageFor(result.error.userMessageKey));
    }
  };

  const runtime: ExportRuntimeStatusDto | null = view?.runtime ?? null;

  const jobs = view?.jobs ?? [];
  // While the panel is closed, its button says how far the export under way is: the
  // oldest one not finished, as they run in the order they were asked for.
  const underWay = open ? undefined : jobs.findLast(isActive);

  return (
    <div
      className="export"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation(); // the editor would clear its selection
          setOpen(false);
          openButton.current?.focus();
        }
      }}
    >
      <button
        ref={openButton}
        type="button"
        className="primary export-button"
        aria-expanded={open}
        aria-controls="export-panel"
        data-testid="export-open"
        onClick={() => setOpen((value) => !value)}
      >
        {underWay === undefined
          ? 'Export'
          : `Exporting ${Math.round(underWay.job.progress * 100)}%`}
      </button>
      {open && (
        <section className="export-panel" id="export-panel" role="dialog" aria-label="Export video">
          <header>
            <h3>Export video</h3>
            <button
              type="button"
              className="ghost icon-button"
              onClick={() => setOpen(false)}
              aria-label="Close export panel"
              title="Close"
            >
              <Icon name="close" />
            </button>
          </header>
          <Row label="Quality">
            <Select
              label="Quality"
              testId="export-preset"
              value={presetId}
              options={QUALITIES}
              onChange={setPresetId}
            />
          </Row>
          {runtime?.available === false && (
            <p className="note" role="status">
              {runtime.reason === null
                ? 'The approved video encoder is unavailable.'
                : messageFor(`errors.${runtime.reason}`)}
            </p>
          )}
          <button
            type="button"
            className="primary"
            data-testid="export-start"
            disabled={busy || runtime?.available !== true}
            onClick={() => void enqueue()}
          >
            {busy ? 'Preparing…' : 'Choose file and export'}
          </button>
          {error !== null && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          {jobs.length > 0 && (
            <div className="rows" role="group" aria-label="Export queue">
              {jobs.map((entry) => (
                <article className="export-job" key={entry.job.id}>
                  <Row label={JOB_LABELS[entry.job.state]}>
                    <span className="row-value">
                      {isActive(entry)
                        ? `${Math.round(entry.job.progress * 100)}%`
                        : WHEN.format(new Date(entry.job.createdAtUs / 1_000))}
                    </span>
                    {isActive(entry) && (
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => void cancel(entry.job.id)}
                      >
                        Cancel
                      </button>
                    )}
                  </Row>
                  {isActive(entry) && (
                    <progress max={1} value={entry.job.progress} aria-label="Export progress" />
                  )}
                  {entry.error !== null && (
                    <p className="note">{messageFor(entry.error.userMessageKey)}</p>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
