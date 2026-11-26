import { type AcadusWorkspace, NO_OPERATION, type Operation, ToolError } from '../contracts';
import type { AcadusKbResult } from '../kb/AcadusKbCli';
import { KnowledgeBaseError } from '../kb/errors';
import { asObject, contentOrNull } from '../kb/jsonAccess';
import { KnowledgeBaseServiceKey } from '../kb/KnowledgeBaseService';
import {
  type ExportVersion,
  type ExportedRun,
  type RunExportService,
  RunExportError,
  RunExportServiceKey,
} from '../records';
import { discussResultHint } from '../trajectory/DiscussResult';
import {
  type IdeationService,
  type RecordResultInfo,
  type RecordRunResultRequest,
  RESULT_OUTCOMES,
  RESULT_TESTS_PATTERN,
  UNKNOWN_EXPORT_FORMAT_TEXT,
} from './IdeationService';

export class IdeationServiceImpl implements IdeationService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get kb() {
    return this.workspace.get(KnowledgeBaseServiceKey);
  }

  /** The export of C1, with its refusals reported as tool errors (Kotlin: `guarded`). */
  private async guarded<T>(work: (exporter: RunExportService) => Promise<T>): Promise<T> {
    try {
      return await work(this.workspace.get(RunExportServiceKey));
    } catch (error) {
      if (error instanceof RunExportError) throw new ToolError(error.message);
      throw error;
    }
  }

  async recordRunResult(
    request: RecordRunResultRequest,
    operation: Operation = NO_OPERATION,
  ): Promise<RecordResultInfo> {
    const outcome = request.outcome.trim().toLowerCase();
    if (!(RESULT_OUTCOMES as readonly string[]).includes(outcome)) {
      throw new ToolError(
        `Unknown outcome '${request.outcome}'. Use one of: ${RESULT_OUTCOMES.join(', ')}.`,
      );
    }
    if (request.statement.trim() === '') {
      throw new ToolError("Pass the statement: what the run showed, in a person's words.");
    }
    const tests = (request.tests ?? '').trim();
    if (tests !== '' && !RESULT_TESTS_PATTERN.test(tests)) {
      throw new ToolError(
        "'tests' is <idea id>@<version>, for example idea-trust-calibration-probe-k3x5q2@2, or acadus-kb:<kb id>/<idea id>@<version>.",
      );
    }

    // The connection and the installed acadus-kb decide before anything is written.
    const problem = await this.kb.recordResultProblem();
    if (problem !== undefined) return { success: false, supported: false, message: problem };

    const runId = request.runId.trim();
    const attempt = async (format: ExportVersion): Promise<[ExportedRun, AcadusKbResult]> => {
      const written = await this.guarded((exporter) => exporter.export(runId, format));
      let answer: AcadusKbResult;
      try {
        answer = await this.kb.recordResult(
          written.file,
          outcome,
          request.statement.trim(),
          tests === '' ? undefined : tests,
          operation,
        );
      } catch (error) {
        if (error instanceof KnowledgeBaseError) throw new ToolError(error.message);
        throw error;
      }
      return [written, answer];
    };

    let [exported, result] = await attempt(request.format ?? 'acadus-run/2');
    if (
      request.format === undefined &&
      !result.ok &&
      (result.failureMessage() + result.stdout + result.stderr).includes(UNKNOWN_EXPORT_FORMAT_TEXT)
    ) {
      [exported, result] = await attempt('acadus-run/1');
    }
    const exportPath =
      this.workspace.relativeOf(exported.file)?.replaceAll('\\', '/') ?? exported.file;
    if (!result.ok) {
      return {
        success: false,
        supported: true,
        message: result.failureMessage(),
        exportPath,
        exportFormat: exported.export.format,
      };
    }
    const id = contentOrNull(asObject(result.json?.['result'])?.['id']);
    const lastLine = result.stdout
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '')
      .pop();
    return {
      success: true,
      supported: true,
      message: id !== undefined ? `Recorded ${id}.` : 'Recorded the result.',
      exportPath,
      exportFormat: exported.export.format,
      resultId: id,
      acadusKbResult: lastLine,
      next: id !== undefined ? discussResultHint(id) : undefined,
    };
  }

  async confirmationDetails(
    runId: string,
    outcome: string,
    statement: string,
    tests: string,
  ): Promise<string> {
    const clean = runId.trim();
    const recorded = (await this.guarded((exporter) => exporter.loadRecord(clean))).tests ?? [];
    const declared = recorded.map((t) => `${t.idea}@${t.version}`).join(', ');
    const versions =
      tests.trim() !== ''
        ? tests.trim()
        : declared !== ''
          ? declared
          : 'the idea version the export names (none is declared)';
    return (
      `An AI agent wants to record the run '${clean}' as a '${outcome}' result testing ${versions} in the knowledge base: ${statement}\n` +
      "acadus-kb will file a status proposal for a person to decide; the idea's status is not changed."
    );
  }
}
