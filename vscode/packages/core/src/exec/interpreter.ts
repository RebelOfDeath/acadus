import type { AcadusWorkspace } from '../contracts/workspace';
import type { Producer } from '../model/provenance';
import {
  type InterpreterLocator,
  InterpreterLocatorKey,
  resolveInterpreter,
  VirtualEnvLocator,
} from '../runformat/InterpreterLocator';

/** The interpreter locator of a workspace: the one the extension registered, else the default that reads the project. */
export function interpreterLocatorOf(workspace: AcadusWorkspace): InterpreterLocator {
  return workspace.tryGet(InterpreterLocatorKey) ?? new VirtualEnvLocator(workspace);
}

/**
 * The interpreter a built-in run uses for a producer that does not name its own. It is the same resolution the
 * environment identity of a fingerprint uses (`resolveInterpreter` in `runformat/`), so the two can never diverge.
 * Kotlin: `ExecutionService.resolveInterpreter` (RUN-05).
 */
export function resolveProjectInterpreter(
  workspace: AcadusWorkspace,
  producer: Producer,
): Promise<string | undefined> {
  return resolveInterpreter(workspace, producer);
}
