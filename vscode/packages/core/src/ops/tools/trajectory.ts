import { bool, int, str } from '../args';
import { ToolError } from '../../contracts/errors';
import { discussConfirmationText, sessionRoute } from '../../trajectory';
import { KbTabOpenerKey } from '../seams';
import type { ToolContext, ToolHandlers } from '../ToolContext';
import { TrajectoryOps, discussResultJson } from '../TrajectoryOps';
import type { DiscussResultInfo } from '../../trajectory';

async function openRoute(ctx: ToolContext, route: string | undefined): Promise<void> {
  if (route !== undefined) await ctx.workspace.tryGet(KbTabOpenerKey)?.openKnowledgeBase(route);
}

/** Handlers of the trajectory toolset (parity item AGT-54). Kotlin: `AcadusTrajectoryToolset`. */
export const trajectoryTools: ToolHandlers = {
  async acadus_idea_trajectory(ctx, args) {
    const ideaId = str(args, 'ideaId');
    const ops = new TrajectoryOps(ctx.workspace);
    const info = await ctx.task('Acadus: reading the trajectory of an idea', (operation) =>
      ops.trajectory(
        ideaId,
        str(args, 'kinds'),
        int(args, 'version'),
        int(args, 'limit'),
        operation,
      ),
    );
    if (bool(args, 'open')) {
      await ctx.workspace.tryGet(KbTabOpenerKey)?.openTrajectory(ideaId.trim());
    }
    return info;
  },

  async acadus_discuss_result(ctx, args) {
    const resultId = str(args, 'resultId');
    const send = bool(args, 'send');
    const session = str(args, 'session');
    const ops = new TrajectoryOps(ctx.workspace);

    const problem = await ops.problem();
    if (problem !== undefined) throw new ToolError(problem);

    let info: DiscussResultInfo;
    if (session.trim() === '') {
      await ctx.confirm(
        'Acadus: start an ideation session about a result',
        `An AI agent wants to start a session in the knowledge base about result '${resultId.trim()}'. Starting a session calls no model and costs nothing; ` +
          'every reader of the knowledge base can see it.' +
          (send
            ? ' It also asks to send the result as the first turn, which you will be asked about separately.'
            : ''),
      );
      info = await ctx.task('Acadus: starting a session', (operation) =>
        ops.start(resultId, operation),
      );
      await openRoute(ctx, info.route);
      if (info.seeded || !send) return discussResultJson(info);
    } else {
      const seed = await ops.seedText(resultId);
      info = {
        success: true,
        message: `Using session ${session.trim()}.`,
        resultId: resultId.trim(),
        sessionId: session.trim(),
        route: sessionRoute(session.trim()),
        seeded: false,
        seedSent: false,
        seedText: seed,
      };
      if (!send) return discussResultJson(info);
    }

    const sessionId = info.sessionId;
    if (sessionId === undefined) return discussResultJson(info);
    const seedText = info.seedText;
    const estimate = await ctx.task('Acadus: estimating the cost of a turn', (operation) =>
      ops.estimate(sessionId, seedText, operation),
    );
    await ctx.confirm(
      'Acadus: send a result to the assistant (calls a model)',
      discussConfirmationText(info.resultId, estimate),
    );
    const failure = await ctx.task('Acadus: sending the result as a turn', (operation) =>
      ops.send(sessionId, seedText, operation),
    );
    if (failure !== null) {
      return discussResultJson({
        ...info,
        success: false,
        message: `The turn was not sent: ${failure}`,
        estimatedCostUsd: estimate,
      });
    }
    await openRoute(ctx, info.route);
    return discussResultJson({
      ...info,
      seedSent: true,
      estimatedCostUsd: estimate,
      message: `Sent the result as the first turn of ${sessionId}.`,
    });
  },
};
