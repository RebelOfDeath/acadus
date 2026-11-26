import {
  AiRewriteServiceKey,
  createWorkspaceResolver,
  ExecutionServiceKey,
  FingerprintServiceKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
  TOOL_HANDLERS,
  Toolbox,
  TOOL_SPECS,
  McpSessionKey,
  registerOpsServices,
  type ServiceRegistration,
  type ToolHandlers,
} from '../../src';
import { VcsProvenanceServiceKey } from '../../src/git/VcsProvenanceService';
import { registerGroundingServices } from '../../src/grounding';
import { registerPropagationServices, PropagationServiceImpl } from '../../src/propagation';
import type { Producer } from '../../src/model/provenance';
import { latexWorkspace } from '../latex/helpers';
import {
  FakeExecution,
  FakeFingerprints,
  FakeGraph,
  FakeRewrite,
  FakeStaleness,
  FakeVcs,
} from '../propagation/fakes';

/** The runner kind a test wants `ExecutionService.runnerKind()` to report. */
export class KindedExecution extends FakeExecution {
  kind: 'acadus-exp' | 'built-in' = 'built-in';
  override runnerKind(): 'acadus-exp' | 'built-in' {
    return this.kind;
  }
}

/**
 * A project with the real LaTeX, propagation and grounding services, fake graph, staleness, fingerprints,
 * execution and AI rewrite (those of the propagation tests), and a toolbox over all of it with the
 * session state of the MCP tools.
 */
export function opsFixture(
  files: Record<string, string>,
  producers: Producer[],
  options: { handlers?: ToolHandlers } = {},
) {
  const vcs = new FakeVcs();
  const holder: { execution?: KindedExecution } = {};
  const fakes: ServiceRegistration = (registry) => {
    registry.register(FingerprintServiceKey, (ws) => new FakeFingerprints(ws));
    registry.register(ProvenanceGraphServiceKey, (ws) => new FakeGraph(ws, producers));
    registry.register(StalenessDetectorKey, (ws) => new FakeStaleness(ws));
    registry.register(ExecutionServiceKey, () => (holder.execution = new KindedExecution()));
    registry.register(AiRewriteServiceKey, () => new FakeRewrite());
    registry.register(VcsProvenanceServiceKey, () => vcs);
  };
  const ctx = latexWorkspace(files, {
    registrations: [
      registerOpsServices,
      registerGroundingServices,
      registerPropagationServices,
      fakes,
    ],
  });
  const state = { brave: false };
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers: options.handlers ?? TOOL_HANDLERS,
    resolver: createWorkspaceResolver(
      () => [ctx.workspace],
      () => undefined,
    ),
    braveMode: () => state.brave,
  });
  const execution = ctx.workspace.get(ExecutionServiceKey) as KindedExecution;
  return {
    ...ctx,
    state,
    toolbox,
    graph: ctx.workspace.get(ProvenanceGraphServiceKey) as FakeGraph,
    staleness: ctx.workspace.get(StalenessDetectorKey) as FakeStaleness,
    execution,
    rewrite: ctx.workspace.get(AiRewriteServiceKey) as FakeRewrite,
    session: ctx.workspace.get(McpSessionKey),
    propagation: new PropagationServiceImpl(ctx.workspace),
    write: (relative: string, text: string) => ctx.platform.fs.writeFile(ctx.abs(relative), text),
    read: (relative: string) => ctx.platform.fs.readText(ctx.abs(relative)),
    async call(name: string, args: Record<string, unknown> = {}) {
      const outcome = await toolbox.call(name, args);
      let json: unknown;
      try {
        json = outcome.isError ? undefined : JSON.parse(outcome.text);
      } catch {
        json = undefined;
      }
      return { ...outcome, json };
    },
  };
}
