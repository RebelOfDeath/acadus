import type { AcadusWorkspace } from '../contracts/workspace';
import type { Producer } from '../model/provenance';
import {
  type InterpreterLocator,
  InterpreterLocatorKey,
  VirtualEnvLocator,
} from '../runformat/InterpreterLocator';

/** The interpreter locator of a workspace: the one the extension registered, else the default that reads the project. */
export function interpreterLocatorOf(workspace: AcadusWorkspace): InterpreterLocator {
  return workspace.tryGet(InterpreterLocatorKey) ?? new VirtualEnvLocator(workspace);
}

/** The names the PATH probe tries, in order. Kotlin: `ExecutionService.resolveInterpreter`. */
const PROBE_NAMES = ['python3', 'python'] as const;
const PROBE_TIMEOUT_MS = 15_000;

/**
 * The interpreter a built-in run uses for a producer that does not name its own: the one the locator finds from
 * configuration (the Python extension's choice in the editor, else a virtual environment in the project) when it exists,
 * else the first of `python3`, `python` that answers `--version` with exit code 0, else `undefined`. Kotlin:
 * `ExecutionService.resolveInterpreter` (RUN-05). The locator is also what staleness and the environment identity use, so
 * it never probes `PATH`; only this function does.
 */
export async function resolveProjectInterpreter(
  workspace: AcadusWorkspace,
  producer: Producer,
): Promise<string | undefined> {
  const configured = await interpreterLocatorOf(workspace).locate(producer);
  if (configured !== undefined && (await workspace.platform.fs.stat(configured)) !== undefined) {
    return configured;
  }
  for (const name of PROBE_NAMES) {
    const result = await workspace.platform.process.run({
      argv: [name, '--version'],
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (result.startError === undefined && result.exitCode === 0) return name;
  }
  return undefined;
}
