import { optStr, optStrMap, str } from '../args';
import { RegenerationOps } from '../RegenerationOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the regeneration toolset (parity items AGT-42, RWR-21). Kotlin: `AcadusRegenerationToolset`. */
export const regenerationTools: ToolHandlers = {
  acadus_regenerate: async (ctx, args) => {
    const ops = new RegenerationOps(ctx.workspace, ctx.session);
    const target = optStr(args, 'target');
    const params = optStrMap(args, 'params');
    const id = await ops.resolveProducer(optStr(args, 'producerId'), optStr(args, 'artifactId'));
    ops.checkRunnerFor(target, params);
    await ctx.confirm(
      `Acadus: regenerate '${id}'`,
      `An AI agent wants to rerun producer '${id}'${target === null ? '' : ` on target '${target}'`} and propagate its outputs.`,
    );
    return await ctx.task(`Acadus: regenerating ${id}`, (operation) =>
      ops.regenerate(id, operation, target, params),
    );
  },

  acadus_regenerate_all_stale: async (ctx, args) => {
    const ops = new RegenerationOps(ctx.workspace, ctx.session);
    const target = optStr(args, 'target');
    ops.checkRunnerFor(target, null);
    await ctx.confirm(
      'Acadus: regenerate all stale artifacts',
      'An AI agent wants to rerun every producer with stale artifacts.',
    );
    return await ctx.task('Acadus: regenerating stale artifacts', (operation) =>
      ops.regenerateAllStale(operation, target),
    );
  },

  acadus_propagate_from_outputs: async (ctx, args) => {
    const ops = new RegenerationOps(ctx.workspace, ctx.session);
    const id = await ops.resolveProducer(str(args, 'producerId'), null);
    return await ctx.task(`Acadus: propagating ${id}`, (operation) =>
      ops.propagateFromOutputs(id, operation),
    );
  },

  acadus_list_pending_rewrites: (ctx) =>
    new RegenerationOps(ctx.workspace, ctx.session).pendingRewrites(),

  acadus_apply_rewrite: (ctx, args) =>
    new RegenerationOps(ctx.workspace, ctx.session).applyRewrite(
      str(args, 'rewriteId'),
      optStr(args, 'replacementText'),
    ),

  acadus_discard_rewrite: (ctx, args) =>
    Promise.resolve(
      new RegenerationOps(ctx.workspace, ctx.session).discardRewrite(str(args, 'rewriteId')),
    ),
};
