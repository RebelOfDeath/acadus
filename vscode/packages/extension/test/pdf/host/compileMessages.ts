import type { CompileOutcome } from '../../../src/pdf/PdfBackend';

/** The result notifications of the compile (XC-15, ACT-93) with the plugin's texts. */
export const COMPILE_TEXT = {
  success: 'LaTeX compiled successfully',
  progress: 'Compiling LaTeX manuscript…',
  failed: 'LaTeX compilation failed',
  openPdf: 'Open PDF',
  showLog: 'Show log',
  busy: 'A LaTeX compile is already running.',
  withErrors: (count: number): string =>
    `LaTeX compiled with errors${count > 1 ? ` (${count} errors)` : ''}, PDF updated`,
  errorsFallback: 'LaTeX errors (PDF still produced)',
} as const;

/** What the notification for an outcome says: severity, title, body and which buttons it has. */
export interface ResultMessage {
  level: 'info' | 'warning' | 'error';
  title: string;
  body: string | undefined;
  actions: ('openPdf' | 'showLog')[];
}

export function describeOutcome(outcome: CompileOutcome, hasPdf: boolean): ResultMessage {
  if (outcome.success && outcome.errorCount === 0) {
    return {
      level: 'info',
      title: COMPILE_TEXT.success,
      body: undefined,
      actions: hasPdf ? ['openPdf'] : [],
    };
  }
  if (outcome.success) {
    return {
      level: 'warning',
      title: COMPILE_TEXT.withErrors(outcome.errorCount),
      body: outcome.firstError ?? COMPILE_TEXT.errorsFallback,
      actions: hasPdf ? ['openPdf'] : [],
    };
  }
  return {
    level: 'error',
    title: COMPILE_TEXT.failed,
    body: outcome.summary,
    actions: ['showLog'],
  };
}
