import path from 'node:path';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import type { Producer } from '../model/provenance';

/**
 * Finds the Python interpreter a producer runs under, from project configuration alone (it never searches `PATH`, so it
 * is cheap enough for staleness checks). Kotlin: `ExecutionService.configuredInterpreter`. The extension registers an
 * implementation that asks the Python extension; without one the default looks at the manifest and at a virtual
 * environment in the project folder.
 */
export interface InterpreterLocator {
  /**
   * The producer's own `interpreter` when it names one, else the project's interpreter, else `undefined`. With `null`
   * the project-wide interpreter.
   */
  locate(producer: Producer | null): Promise<string | undefined>;
}
export const InterpreterLocatorKey = serviceKey<InterpreterLocator>('acadus.interpreterLocator');

/** The interpreter a producer names itself: anything but `project`, taken as written (it is not checked to exist). */
export function declaredInterpreter(producer: Producer | null): string | undefined {
  if (producer === null) return undefined;
  return producer.interpreter !== 'project' ? producer.interpreter : undefined;
}

/**
 * The default locator: the producer's declared interpreter, else `.venv` or `venv` in the project folder when it holds an
 * interpreter. Used until the extension registers one that reads the Python extension's selection.
 */
export class VirtualEnvLocator implements InterpreterLocator {
  constructor(private readonly workspace: AcadusWorkspace) {}

  async locate(producer: Producer | null): Promise<string | undefined> {
    const declared = declaredInterpreter(producer);
    if (declared !== undefined) return declared;
    const windows = this.workspace.platform.env.platform === 'win32';
    for (const folder of ['.venv', 'venv']) {
      const candidate = windows
        ? this.workspace.resolve(folder, 'Scripts', 'python.exe')
        : this.workspace.resolve(folder, 'bin', 'python');
      const stat = await this.workspace.platform.fs.stat(candidate);
      if (stat?.type === 'file') return path.normalize(candidate);
    }
    return undefined;
  }
}

/** The names the `PATH` probe tries, in order. Kotlin: `ExecutionService.resolveInterpreter`. */
const PATH_PROBE_NAMES = ['python3', 'python'] as const;
const PATH_PROBE_TIMEOUT_MS = 15_000;

/** Remembers the interpreter found on `PATH`, so a staleness pass does not start a process for every artifact. */
export interface PathInterpreterCache {
  name?: string;
}

/**
 * The interpreter a producer runs under when it is not one that names its own: the locator's choice (the Python
 * extension's selection, else a virtual environment in the project) when that file exists, else the first of
 * `python3`, `python` on `PATH` that answers `--version` with exit code 0, else `undefined`. A producer that names its own
 * interpreter gets it as written.
 *
 * The built-in runner and the environment identity of a fingerprint both resolve through this one function, so the
 * identity recorded for a run is the identity the fingerprint check computes (decision L20). The Kotlin plugin has no
 * `PATH` step in the identity, since PyCharm always has a project interpreter.
 */
export async function resolveInterpreter(
  workspace: AcadusWorkspace,
  producer: Producer,
  pathCache?: PathInterpreterCache,
): Promise<string | undefined> {
  const declared = declaredInterpreter(producer);
  if (declared !== undefined) return declared;
  const locator = workspace.tryGet(InterpreterLocatorKey) ?? new VirtualEnvLocator(workspace);
  const configured = await locator.locate(producer);
  if (configured !== undefined && (await workspace.platform.fs.stat(configured)) !== undefined) {
    return configured;
  }
  if (pathCache?.name !== undefined) return pathCache.name;
  for (const name of PATH_PROBE_NAMES) {
    const result = await workspace.platform.process.run({
      argv: [name, '--version'],
      timeoutMs: PATH_PROBE_TIMEOUT_MS,
    });
    if (result.startError === undefined && result.exitCode === 0) {
      if (pathCache !== undefined) pathCache.name = name;
      return name;
    }
  }
  return undefined;
}
