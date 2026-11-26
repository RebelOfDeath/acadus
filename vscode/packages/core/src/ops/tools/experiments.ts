import { bool, optStr, str } from '../args';
import { ExperimentOps, recordExperimentJson } from '../ExperimentOps';
import { KbTabOpenerKey } from '../seams';
import type { ToolHandlers } from '../ToolContext';
import { offerDiscussResult } from '../../trajectory/DiscussResultFlow';

/** Handlers of the experiments toolset (parity item AGT-51). Kotlin: `AcadusExperimentsToolset`. */
export const experimentsTools: ToolHandlers = {
  acadus_experiments: (ctx) => new ExperimentOps(ctx.workspace).list(),

  acadus_experiment_status: (ctx, args) =>
    new ExperimentOps(ctx.workspace).status(str(args, 'experimentId')),

  acadus_experiment_compare: (ctx, args) =>
    new ExperimentOps(ctx.workspace).compare(str(args, 'experimentId')),

  async acadus_run_experiment(ctx, args) {
    const ops = new ExperimentOps(ctx.workspace);
    const id = str(args, 'experimentId');
    const target = optStr(args, 'target');
    const rerun = bool(args, 'rerun');
    const details = await ops.runConfirmation(id, target, rerun);
    await ctx.confirm(`Acadus: run experiment '${id.trim()}'`, details);
    return ctx.task(`Acadus: starting experiment ${id.trim()}`, () => ops.run(id, target, rerun));
  },

  acadus_cancel_experiment: (ctx, args) =>
    new ExperimentOps(ctx.workspace).cancel(str(args, 'experimentId')),

  async acadus_record_experiment_result(ctx, args) {
    const ops = new ExperimentOps(ctx.workspace);
    const id = str(args, 'experimentId');
    const outcome = str(args, 'outcome');
    const statement = str(args, 'statement');
    const tests = optStr(args, 'tests') ?? '';
    const details = await ops.recordConfirmation(id, outcome, statement, tests);
    await ctx.confirm('Acadus: record an experiment result in the knowledge base', details);
    const info = await ctx.task('Acadus: recording an experiment result', (operation) =>
      ops.record(id, outcome, statement, tests, operation),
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
    return recordExperimentJson(info);
  },
};
