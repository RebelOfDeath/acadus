import { optStr } from '../args';
import { RunnerOps } from '../RunnerOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the runner toolset (parity item AGT-43). Kotlin: `AcadusRunnerToolset`. */
export const runnerTools: ToolHandlers = {
  acadus_targets: (ctx) => new RunnerOps(ctx.workspace).targets(),

  async acadus_check_target(ctx, args) {
    const target = optStr(args, 'target');
    await ctx.confirm(
      'Acadus: check target',
      `An AI agent wants to run acadus-exp's checks for target '${target ?? 'default'}', which may connect to its host.`,
    );
    return new RunnerOps(ctx.workspace).checkTarget(target);
  },
};
