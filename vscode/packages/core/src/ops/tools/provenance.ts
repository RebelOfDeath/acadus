import { bool, int, optStr, str } from '../args';
import { ProvenanceOps } from '../ProvenanceOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the provenance toolset (parity item AGT-40). Kotlin: `AcadusProvenanceToolset`. */
export const provenanceTools: ToolHandlers = {
  acadus_status: (ctx, args) =>
    new ProvenanceOps(ctx.workspace, ctx.session).status(bool(args, 'reindex')),

  acadus_list_artifacts: async (ctx, args) => ({
    artifacts: await new ProvenanceOps(ctx.workspace, ctx.session).listArtifacts(
      optStr(args, 'producerId'),
      bool(args, 'staleOnly'),
    ),
  }),

  acadus_list_producers: async (ctx) => ({
    producers: await new ProvenanceOps(ctx.workspace, ctx.session).listProducers(),
  }),

  acadus_explain_freshness: (ctx, args) =>
    new ProvenanceOps(ctx.workspace, ctx.session).explainFreshness(str(args, 'producerId')),

  acadus_list_bindings: (ctx) => new ProvenanceOps(ctx.workspace, ctx.session).listBindings(),

  acadus_verify_values: async (ctx) => ({
    mismatches: await new ProvenanceOps(ctx.workspace, ctx.session).verifyValues(),
  }),

  acadus_list_runs: async (ctx, args) => ({
    runs: await new ProvenanceOps(ctx.workspace, ctx.session).listRuns(
      optStr(args, 'producerId'),
      int(args, 'limit'),
    ),
  }),

  acadus_read_run_log: (ctx, args) =>
    new ProvenanceOps(ctx.workspace, ctx.session).readRunLog(
      str(args, 'runId'),
      str(args, 'stream'),
      int(args, 'maxChars'),
    ),
};
