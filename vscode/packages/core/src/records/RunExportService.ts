import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import type { RunRecord } from '../model/runRecord';
import {
  buildRunExport,
  EXPORT_FORMAT,
  EXPORT_NAME,
  type ExportVersion,
  ExportRefusal,
  encodeRunExportWithinLimit,
  RunExportError,
  type RunExportDocument,
  utf8Length,
  exportProjectName,
} from './RunExport';
import { kotlinIsBlank } from '../runformat/kotlinText';
import { RunRecordStoreKey } from './RunRecordStore';

/** An export written to `file`. */
export interface ExportedRun {
  /** Absolute path of `.acadus/exports/<run id>.json`. */
  readonly file: string;
  /** Project-relative path with `/`. */
  readonly relativePath: string;
  readonly export: RunExportDocument;
  readonly bytes: number;
}

/**
 * Writes `.acadus/exports/<run id>.json` for a finished run. The export is built from the run record alone: its
 * fingerprint (taken right after the run) and its `tests` declaration (as the manifest had it then), so exporting
 * an earlier run stays true after the producer or the manifest has changed. Only the project's name is read from
 * the current manifest. Kotlin: `RunExportService`.
 */
export interface RunExportService {
  /**
   * Finds the record of `runId`, builds its export in `version` (`acadus-run/2` by default), and writes it
   * atomically. Throws a {@link RunExportError}, whose `code` is the refusal's stable reason.
   */
  export(runId: string, version?: ExportVersion): Promise<ExportedRun>;
  /** The run record of `runId`, for a caller that wants to show what an export will say before writing it. */
  loadRecord(runId: string): Promise<RunRecord>;
}
export const RunExportServiceKey = serviceKey<RunExportService>('acadus.runExport');

export class RunExportServiceImpl implements RunExportService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  /** The manifest's top-level `project:` when it has one, else the project root folder's name. */
  private async declaredProjectName(): Promise<string> {
    const fs = this.workspace.platform.fs;
    try {
      const text = await fs.readText(this.workspace.resolve('.acadus', 'manifest.yaml'));
      const manifest: unknown = parseYaml(text);
      if (typeof manifest === 'object' && manifest !== null && !Array.isArray(manifest)) {
        const declared = (manifest as Record<string, unknown>)['project'];
        if (typeof declared === 'string' && !kotlinIsBlank(declared)) return declared;
      }
    } catch {
      // A missing or unreadable manifest names no project.
    }
    return this.workspace.name;
  }

  private async findRecord(runId: string): Promise<{ record: RunRecord; fileId: string }> {
    if (!EXPORT_NAME.test(runId)) {
      throw new RunExportError(
        `'${runId}' is not a run id (letters, digits, and . _ : + -).`,
        ExportRefusal.INVALID_NAME,
      );
    }
    const found = await this.workspace.get(RunRecordStoreKey).find(runId);
    if (found === undefined) {
      throw new RunExportError(
        `No run '${runId}' in .acadus/runs. The Runs tab lists the runs; a run id is the name of its .json file.`,
        ExportRefusal.NO_SUCH_RUN,
      );
    }
    return { record: found.record, fileId: found.fileId };
  }

  async loadRecord(runId: string): Promise<RunRecord> {
    return (await this.findRecord(runId)).record;
  }

  async export(runId: string, version: ExportVersion = EXPORT_FORMAT): Promise<ExportedRun> {
    const { record, fileId } = await this.findRecord(runId);
    const project = exportProjectName(await this.declaredProjectName());
    const document = buildRunExport(project, record, fileId, record.tests ?? [], version);
    const text = encodeRunExportWithinLimit(document);
    const relativePath = `.acadus/exports/${document.run.run_id}.json`;
    const file = this.workspace.resolve('.acadus', 'exports', `${document.run.run_id}.json`);
    await this.workspace.platform.fs.mkdir(path.dirname(file));
    await this.workspace.platform.fs.writeFileAtomic(file, text);
    return { file, relativePath, export: document, bytes: utf8Length(text) };
  }
}
