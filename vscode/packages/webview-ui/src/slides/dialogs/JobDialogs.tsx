import { useEffect, useRef, useState } from 'preact/hooks';
import type { PptxReport } from '../engine';
import { exportPdf, exportPowerPoint, JobError, presentDeck, type Progress } from '../jobs';
import type { Store } from '../store';
import { DialogBox } from '../shell/Dialog';

type JobState =
  { kind: 'idle' } | { kind: 'running'; text: string } | { kind: 'failed'; text: string };

/** Runs one job at a time, which closing the dialog stops. */
function useJob() {
  const [state, setState] = useState<JobState>({ kind: 'idle' });
  const abort = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => abort.current?.abort(), []);
  const run = async (job: (progress: Progress) => Promise<void>) => {
    const controller = (abort.current = new AbortController());
    const show = (next: JobState) => !controller.signal.aborted && setState(next);
    setState({ kind: 'running', text: 'Starting.' });
    try {
      await job({ signal: controller.signal, report: (text) => show({ kind: 'running', text }) });
      show({ kind: 'idle' });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      show({
        kind: 'failed',
        text: error instanceof JobError ? text : `Something went wrong. ${text}`,
      });
    }
  };
  const cancel = () => {
    abort.current?.abort();
    setState({ kind: 'idle' });
  };
  return { state, run, cancel };
}

function JobStatus(props: { state: JobState }) {
  const { state } = props;
  return (
    <p class={state.kind === 'failed' ? 'sl-job sl-job--failed' : 'sl-job'} role="status">
      {state.kind === 'running' ? <span class="sl-spinner" aria-hidden="true" /> : null}
      {state.kind === 'idle' ? '' : state.text}
    </p>
  );
}

const FORMATS = [
  {
    id: 'editable',
    label: 'PowerPoint, editable',
    text: 'Text, lists, tables and pictures stay editable. Fonts can look a little different.',
  },
  {
    id: 'pictures',
    label: 'PowerPoint, pictures',
    text: 'Each slide is one picture that looks exactly as here. Nothing in it can be edited.',
  },
  { id: 'pdf', label: 'PDF', text: 'The slides as TeX makes them, with a page for each step.' },
] as const;

export function ExportDialog(props: { store: Store; onClose: () => void }) {
  const { store, onClose } = props;
  const [format, setFormat] = useState<(typeof FORMATS)[number]['id']>('editable');
  const [report, setReport] = useState<PptxReport>();
  const { state, run, cancel } = useJob();
  const running = state.kind === 'running';
  if (report) return <ReportDialog report={report} onClose={onClose} />;
  const start = () =>
    void run(async (progress) => {
      if (format === 'pdf') {
        if (await exportPdf(store, progress)) {
          onClose();
          store.notify('The PDF is saved.');
        }
        return;
      }
      const result = await exportPowerPoint(store, format, progress);
      if (result.saved) setReport(result.report);
    });
  return (
    <DialogBox
      title="Export"
      onClose={onClose}
      footer={
        <>
          <JobStatus state={state} />
          <button type="button" class="tz-text-button" onClick={running ? cancel : onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="tz-text-button sl-primary"
            disabled={running}
            onClick={start}
          >
            Export
          </button>
        </>
      }
    >
      <fieldset class="sl-options" disabled={running}>
        <legend class="acadus-visually-hidden">Format</legend>
        {FORMATS.map((entry, i) => (
          <label key={entry.id} class="sl-option">
            <input
              type="radio"
              name="format"
              value={entry.id}
              checked={format === entry.id}
              {...(i === 0 ? { 'data-first': true } : {})}
              onChange={() => setFormat(entry.id)}
            />
            <span>
              <strong>{entry.label}</strong>
              <span class="acadus-muted">{entry.text}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </DialogBox>
  );
}

function ReportDialog(props: { report: PptxReport; onClose: () => void }) {
  const { report, onClose } = props;
  const bySlide = new Map<number, PptxReport['pictures']>();
  for (const picture of report.pictures)
    bySlide.set(picture.slide, [...(bySlide.get(picture.slide) ?? []), picture]);
  return (
    <DialogBox
      title="The PowerPoint file is saved"
      onClose={onClose}
      footer={
        <button type="button" class="tz-text-button sl-primary" data-first onClick={onClose}>
          Close
        </button>
      }
    >
      <p>
        It has {report.slides} {report.slides === 1 ? 'slide' : 'slides'}.{' '}
        {report.pictures.length === 0
          ? 'Everything in it can be edited.'
          : 'These parts are pictures:'}
      </p>
      {report.pictures.length > 0 ? (
        <ul class="sl-report">
          {[...bySlide].map(([slide, pictures]) => (
            <li key={slide}>
              Slide {slide + 1}
              <ul>
                {[...new Set(pictures.map((p) => p.reason))].map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
      {report.warnings.length > 0 ? (
        <>
          <p>Please check:</p>
          <ul class="sl-report">
            {report.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </>
      ) : null}
    </DialogBox>
  );
}

export function PresentDialog(props: { store: Store; onClose: () => void }) {
  const { store, onClose } = props;
  const { state, run, cancel } = useJob();
  const running = state.kind === 'running';
  const start = (slide: number) =>
    void run(async (progress) => {
      if (await presentDeck(store, slide, progress)) onClose();
      else throw new JobError('The browser could not be opened.');
    });
  return (
    <DialogBox
      title="Present"
      onClose={onClose}
      footer={
        <>
          <JobStatus state={state} />
          {running ? (
            <button type="button" class="tz-text-button" onClick={cancel}>
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            class="tz-text-button"
            disabled={running || store.state.slide === 0}
            onClick={() => start(store.state.slide)}
          >
            From this slide
          </button>
          <button
            type="button"
            class="tz-text-button sl-primary"
            data-first
            disabled={running}
            onClick={() => start(0)}
          >
            From the start
          </button>
        </>
      }
    >
      <p>The slides open in your browser. Nothing leaves this computer.</p>
      <dl class="sl-keys">
        {(
          [
            ['F', 'Full screen'],
            ['S', 'Window with notes, clock and next slide'],
            ['Space or arrow keys', 'Next and previous step'],
            ['O', 'All slides'],
            ['B', 'Black screen'],
            ['L', 'Laser pointer'],
          ] as const
        ).map(([key, text]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </DialogBox>
  );
}
