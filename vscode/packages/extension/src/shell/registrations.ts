import {
  createAgentRegistration,
  InterpreterLocatorKey,
  registerIdeationServices,
  registerKbServices,
  registerManifestServices,
  registerTrajectoryServices,
  registerGitServices,
  registerImplementationServices,
  registerRecordServices,
  registerRunFormatServices,
  registerAiServices,
  registerConfigServices,
  type ServiceRegistration,
} from '@acadus/core';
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
  // C8: implementation records, plans and flows.
  registerImplementationServices,
  // C2: the manifest reader that the implementation services read manifests with.
  registerManifestServices,
  // C6: the knowledge base, its sign-in helpers, the trajectory, Discuss Result and result recording.
  registerKbServices,
  registerTrajectoryServices,
  registerIdeationServices,
  // C3, C5, C7: add the registration of each area here when it lands on main.
];
