import {
  createAgentRegistration,
  registerExecServices,
  registerExpServices,
  InterpreterLocatorKey,
  ManifestReaderKey,
  type ServiceKey,
  registerGitServices,
  registerGraphServices,
  registerGroundingServices,
  registerIdeationServices,
  registerImplementationServices,
  registerKbServices,
  registerLatexServices,
  registerManifestServices,
  registerMigrationServices,
  registerOpsServices,
  registerOverleafServices,
  registerPropagationServices,
  registerPythonServices,
  registerRecordServices,
  registerReferencesServices,
  registerRunFormatServices,
  registerScaffoldServices,
  registerSetupServices,
  registerSkillServices,
  registerStalenessServices,
  registerSlidesServices,
  registerTikzServices,
  TikzEngineKey,
  tikzEngineAt,
  registerTrajectoryServices,
  registerAiServices,
  registerConfigServices,
  type ServiceRegistration,
} from '@acadus/core';
import path from 'node:path';
import { registerKbTabOpener } from '../kb/tabOpener';
import { observingCompilation } from '../latex/CompileHub';
import { PythonInterpreterLocator } from '../python/PythonInterpreterLocator';
import { createVscodePythonPort } from '../python/vscodePythonPort';

/**
 * Every service registration of the core areas, in one list. A workspace is built from this list, so a
 * service exists in every folder with Acadus as soon as its registration is here. Each core area exports one
 * `ServiceRegistration` from `packages/core/src/<area>/register.ts`; the lead (or the area's workstream, when
 * it lands) adds one import and one entry below, in this order:
 *
 *   C1 run format and records, C2 manifest and graph, C3 LaTeX and propagation, C4 agents and AI,
 *   C5 runners and experiments, C6 knowledge base, C7 references and Overleaf, C8 implementation.
 *
 * Factories run on the first `get` and must not start work, so a long list costs nothing at activation.
 */
/**
 * A registration without some of its keys. The implementation area registers a stand-in manifest reader
 * under the key that C2's reader owns, and a workspace composes one of the two.
 */
function withoutKeys(
  registration: ServiceRegistration,
  skipped: readonly ServiceKey<unknown>[],
): ServiceRegistration {
  return (registry) =>
    registration({
      register: (key, factory) => {
        if (!skipped.some((s) => s.id === key.id)) registry.register(key, factory);
      },
    });
}

export const CORE_REGISTRATIONS: readonly ServiceRegistration[] = [
  // C4: the layered configuration, the agent service with its engines, the AI rewrite service.
  registerConfigServices,
  createAgentRegistration(),
  registerAiServices,
  // C1: run format, records and git.
  registerRunFormatServices,
  registerRecordServices,
  registerGitServices,
  // The interpreter a producer runs under comes from the Python extension's selection for the folder.
  (registry) =>
    registry.register(
      InterpreterLocatorKey,
      (workspace) => new PythonInterpreterLocator(workspace, createVscodePythonPort()),
    ),
  // C2: manifest, graph, staleness, Python artifact detection.
  registerManifestServices,
  registerGraphServices,
  registerStalenessServices,
  registerPythonServices,
  // C3: LaTeX, propagation, grounding.
  // The compile results of every caller reach the Problems panel and the notifications.
  observingCompilation(registerLatexServices),
  registerPropagationServices,
  registerGroundingServices,
  // The host side of the TikZ diagram editor.
  registerTikzServices,
  // The host side of the slide editor.
  registerSlidesServices,
  // The diagram engine of the acadus_tikz tools: the copy the editor page ships with, read on first use.
  (registry) =>
    registry.register(TikzEngineKey, () =>
      tikzEngineAt(
        path.resolve(__dirname, '..', 'media', 'webview', 'tikz', 'engine', 'engine.mjs'),
      ),
    ),
  // C7: references, Overleaf, scaffold, migration, skills.
  registerReferencesServices,
  registerOverleafServices,
  registerScaffoldServices,
  registerSetupServices,
  registerMigrationServices,
  registerSkillServices,
  // C8: implementation records, plans and flows. Its stand-in manifest reader is left out; C2's is used.
  withoutKeys(registerImplementationServices, [ManifestReaderKey]),
  // C6: the knowledge base (needs the configuration services above and registers the implementation flow's
  // ImplementationKbKey), trajectory and ideation.
  registerKbServices,
  registerTrajectoryServices,
  registerIdeationServices,
  // C5: the execution service with the built-in runner, and the acadus-exp services (CLI, targets, run monitor,
  // installer, experiments).
  registerExecServices,
  registerExpServices,
  // E7: the pending rewrites, Overleaf conflicts and template migration of the MCP tools (per folder).
  registerOpsServices,
  // E6: the tab opener the tools of the MCP host use to show a knowledge base page or a trajectory.
  registerKbTabOpener,
];
