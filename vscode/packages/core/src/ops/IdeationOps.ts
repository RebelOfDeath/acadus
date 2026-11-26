import { ToolError } from '../contracts/errors';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import { IdeationServiceKey, type RecordResultInfo } from '../ideation/IdeationService';
import { type ExportVersion, RunExportError, RunExportServiceKey } from '../records';
import { requireAcadusProject, relativize } from './support';

/** Kotlin: `RunExportTestInfo`. */
export interface RunExportTestInfo {
  kb: string | null;
  idea: string;
  version: number;
}

/** What `acadus_export_run` reports. Kotlin: `RunExportInfo`. */
export interface RunExportInfo {
  /** Project-relative path of the written file, with forward slashes. */
  path: string;
  format: string;
  bytes: number;
  project: string;
  producerId: string;
  runId: string;
  exitCode: number;
  succeeded: boolean;
  /** The run's state: finished, failed, or cancelled (only those are exported). Null in an `acadus-run/1` export, which has no state. */
  state: string | null;
  inGit: boolean;
  /** The full commit the run was made at, null outside git or before the first commit. */
  commit: string | null;
  dirty: boolean;
  artifacts: string[];
  /** The idea versions the run record carries (the manifest's `tests` when the run started); empty when none. */
  tests: RunExportTestInfo[];
}

/** The export formats a caller may ask for, newest first. */
export function exportVersionOf(format: string): ExportVersion | undefined {
  return format === 'acadus-run/2' || format === 'acadus-run/1' ? format : undefined;
}

/**
 * Exporting a run for acadus-kb and recording what it showed as a result on an idea version. The recording
 * itself is `IdeationService` (workstream C6); this adds the project check, the export summary and the
 * format argument. Kotlin: `IdeationOps`.
 */
export class IdeationOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  async exportRun(runId: string, version: ExportVersion = 'acadus-run/2'): Promise<RunExportInfo> {
    await requireAcadusProject(this.workspace);
    let exported;
    try {
      exported = await this.workspace.get(RunExportServiceKey).export(runId.trim(), version);
    } catch (error) {
      if (error instanceof RunExportError) {
        throw new ToolError(error.message || 'The run could not be exported.');
      }
      throw error;
    }
    const e = exported.export;
    return {
      path: (await relativize(this.workspace, exported.file)).replaceAll('\\', '/'),
      format: e.format,
      bytes: exported.bytes,
      project: e.project,
      producerId: e.producer.id,
      runId: e.run.run_id,
      exitCode: e.run.exit_code,
      succeeded: e.run.exit_code === 0 && !e.run.timed_out && !e.run.cancelled,
      state: e.run.state ?? null,
      inGit: e.run.in_git,
      commit: e.fingerprint.producedAtCommit ?? null,
      dirty: e.fingerprint.producedDirty,
      artifacts: e.producer.artifacts.map((a) => a.id),
      tests: e.tests.map((t) => ({ kb: t.kb ?? null, idea: t.idea, version: t.version })),
    };
  }

  /**
   * The text the confirmation prompt shows: the run, the idea version(s) the result will test, and that a
   * status proposal follows. Refuses an unknown run before anything is asked.
   */
  async confirmationDetails(
    runId: string,
    outcome: string,
    statement: string,
    tests: string,
  ): Promise<string> {
    await requireAcadusProject(this.workspace);
    return this.workspace
      .get(IdeationServiceKey)
      .confirmationDetails(runId, outcome, statement, tests);
  }

  async recordResult(
    runId: string,
    outcome: string,
    statement: string,
    tests: string,
    operation: Operation = NO_OPERATION,
    format?: ExportVersion,
  ): Promise<RecordResultInfo> {
    await requireAcadusProject(this.workspace);
    return this.workspace
      .get(IdeationServiceKey)
      .recordRunResult(
        { runId, outcome, statement, tests, ...(format ? { format } : {}) },
        operation,
      );
  }
}

/** A `RecordResultInfo` with every field of the tool's result: absent values are `null`. */
export function recordResultJson(info: RecordResultInfo): Record<string, unknown> {
  return {
    success: info.success,
    supported: info.supported,
    message: info.message,
    exportPath: info.exportPath ?? null,
    exportFormat: info.exportFormat ?? null,
    resultId: info.resultId ?? null,
    acadusKbResult: info.acadusKbResult ?? null,
    next: info.next ?? null,
  };
}
