import { str } from '../args';
import { ToolError } from '../../contracts/errors';
import { KbTabOpenerKey } from '../seams';
import { IdeationOps, exportVersionOf, recordResultJson } from '../IdeationOps';
import type { ToolHandlers } from '../ToolContext';
import { offerDiscussResult } from '../../trajectory/DiscussResultFlow';

/** Handlers of the ideation toolset (parity item AGT-50). Kotlin: `AcadusIdeationToolset`. */
export const ideationTools: ToolHandlers = {
  async acadus_export_run(ctx, args) {
    const format = str(args, 'format');
    const version =
      format.trim() === '' ? ('acadus-run/2' as const) : exportVersionOf(format.trim());
    if (version === undefined) {
      throw new ToolError(`Unknown export format '${format}'. Use acadus-run/2 or acadus-run/1.`);
    }
    return new IdeationOps(ctx.workspace).exportRun(str(args, 'runId'), version);
  },

  async acadus_record_result(ctx, args) {
    const runId = str(args, 'runId');
    const outcome = str(args, 'outcome');
    const statement = str(args, 'statement');
    const tests = str(args, 'tests');
    const ops = new IdeationOps(ctx.workspace);
    const details = await ops.confirmationDetails(runId, outcome, statement, tests);
    await ctx.confirm('Acadus: record a result in the knowledge base', details);
    const info = await ctx.task('Acadus: recording a result', (operation) =>
      ops.recordResult(runId, outcome, statement, tests, operation),
    );
    if (info.resultId !== undefined) {
      // The offer to discuss the result stays open until the person answers: never wait for it here.
      const opener = ctx.workspace.tryGet(KbTabOpenerKey);
      void offerDiscussResult(
        ctx.workspace,
        info.message,
        {
          resultId: info.resultId,
          outcome: outcome.trim().toLowerCase(),
          statement: statement.trim(),
          tests: tests.trim(),
        },
        { openRoute: (route) => opener?.openKnowledgeBase(route) },
      ).catch((error: unknown) =>
        ctx.workspace.platform.log.warn(
          `The offer to discuss a result failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
    return recordResultJson(info);
  },
};
