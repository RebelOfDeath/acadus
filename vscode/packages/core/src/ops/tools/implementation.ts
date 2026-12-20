import { bool, str } from '../args';
import { ImplementationOpsKey } from '../../implementation';
import { refuseWhileImplementing } from '../implementationGuard';
import type { ToolContext, ToolHandlers } from '../ToolContext';

const opsOf = (ctx: ToolContext) => ctx.workspace.get(ImplementationOpsKey);

/** Handlers of the implementation toolset (parity item AGT-53), over `ImplementationOps` of workstream C8. Kotlin: `AcadusImplementationToolset`. */
export const implementationTools: ToolHandlers = {
  acadus_plan_idea: (ctx, args) =>
    ctx.task('Acadus: planning an idea', (operation) =>
      opsOf(ctx).planIdea(str(args, 'ideaId'), operation),
    ),

  acadus_plans: (ctx, args) => opsOf(ctx).listPlans(str(args, 'status')),

  async acadus_approve_plan(ctx, args) {
    const planId = str(args, 'planId');
    const details = await opsOf(ctx).approveDetails(planId);
    await ctx.confirm('Acadus: approve a plan', details);
    return opsOf(ctx).approve(planId);
  },

  async acadus_implement_plan(ctx, args) {
    const planId = str(args, 'planId');
    // An implement agent that calls this tool would start an implementation inside an implementation.
    await refuseWhileImplementing(ctx.workspace);
    const details = await opsOf(ctx).implementDetails(planId);
    await ctx.confirm('Acadus: implement a plan', details);
    return ctx.task('Acadus: implementing a plan', (operation) =>
      opsOf(ctx).implement(planId, bool(args, 'commitPlan'), operation),
    );
  },

  async acadus_implementation_feedback(ctx, args) {
    const planId = str(args, 'planId');
    const ops = opsOf(ctx);
    const drafts = await ops.feedbackPreview(planId);
    const infos = drafts.map((d) => ops.draftInfo(d));
    if (!bool(args, 'confirm') || drafts.length === 0) {
      return {
        filed: false,
        message:
          drafts.length === 0
            ? 'There is nothing to file.'
            : `Preview only. Call again with confirm true to file ${drafts.length} proposal(s).`,
        drafts: infos,
        proposalIds: [],
      };
    }
    await ctx.confirm(
      'Acadus: file proposals in the knowledge base',
      `An AI agent wants to file ${drafts.length} proposal(s) for plan ${planId} in the knowledge base:\n` +
        drafts
          .map((d) => `- ${d.kind}: ${d.label.trim() !== '' ? d.label : d.statement.slice(0, 80)}`)
          .join('\n') +
        '\nA person accepts or drops each one there; the idea is not changed.',
    );
    const ids = await ctx.task('Acadus: filing proposals', (operation) =>
      ops.feedbackFile(planId, drafts, operation),
    );
    return {
      filed: true,
      message: `Filed ${ids.length} proposal(s).`,
      drafts: infos,
      proposalIds: ids,
    };
  },

  acadus_review_implementation: (ctx, args) => opsOf(ctx).review(str(args, 'planId')),

  acadus_mark_plan_implemented: (ctx, args) =>
    opsOf(ctx).markImplemented(str(args, 'planId'), bool(args, 'force')),
};
