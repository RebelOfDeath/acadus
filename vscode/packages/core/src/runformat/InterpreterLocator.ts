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
