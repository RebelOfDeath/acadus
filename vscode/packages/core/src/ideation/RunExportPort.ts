import { serviceKey } from '../contracts';

/** The formats of a run export. Kotlin: `ExportVersion`. */
export type RunExportFormat = 'acadus-run/2' | 'acadus-run/1';

/** A run export that was written. */
export interface WrittenRunExport {
  /** Absolute path of the file, `.acadus/exports/<run id>.json`. */
  readonly file: string;
  /** The `format` of what was written. */
  readonly format: string;
}

/**
 * What recording a result needs from the run export of workstream C1 (`RunExportService`): write the export
 * of a run, and read the idea versions the run's record names. Both reject with the exporter's own error for
 * an unknown run, a run with no fingerprint, a run that is still going, or paths outside the project; those
 * messages are shown as they are. The lead wires C1's service to this key.
 */
export interface RunExportPort {
  /** Writes the export of `runId` in `format` and returns where it is. */
  exportRun(runId: string, format: RunExportFormat): Promise<WrittenRunExport>;
  /** The `tests` of the run record of `runId`: the idea versions the producer declared when the run started. */
  runTests(runId: string): Promise<readonly { readonly idea: string; readonly version: number }[]>;
}

export const RunExportPortKey = serviceKey<RunExportPort>('acadus.runExportPort');
