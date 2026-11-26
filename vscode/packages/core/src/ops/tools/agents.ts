import { AgentsOps } from '../../agents/AgentsOps';
import { bool, int, optStr } from '../args';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the agents toolset (parity item AGT-52). Kotlin: `AcadusAgentsToolset`. The logic is `AgentsOps` of workstream C4. */
export const agentsTools: ToolHandlers = {
  acadus_agent_jobs: (ctx, args) =>
    new AgentsOps(ctx.workspace).jobs(
      optStr(args, 'role'),
      optStr(args, 'status'),
      int(args, 'limit'),
    ),

  acadus_agent_engines: (ctx, args) => {
    const only = optStr(args, 'engine');
    const ops = new AgentsOps(ctx.workspace);
    return bool(args, 'check')
      ? ctx.task('Acadus: checking agent engines', (operation) =>
          ops.engines(true, only, operation),
        )
      : ops.engines(false, only, ctx.operation);
  },
};
