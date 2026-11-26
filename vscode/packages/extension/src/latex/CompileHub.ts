import {
  type AcadusWorkspace,
  type CompilationResult,
  type Disposable,
  LaTeXCompilationServiceKey,
  type ServiceKey,
  type ServiceRegistration,
  toDisposable,
} from '@acadus/core';

export type CompileListener = (workspace: AcadusWorkspace, result: CompilationResult) => void;

/**
 * Where the result of every compile passes, whoever asked for it (the command, the PDF sync, an agent
 * tool). The LaTeX compilation service is wrapped when its workspace builds it, so the extension sees the
 * full result (with the diagnostics) that the `compileFinished` event does not carry. The shell subscribes
 * once at activation.
 */
export class CompileHub {
  private readonly listeners = new Set<CompileListener>();
  private readonly last = new Map<string, CompilationResult>();

  onResult(listener: CompileListener): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  /** The result of the last compile of a workspace, by its root. */
  lastResult(workspace: AcadusWorkspace): CompilationResult | undefined {
    return this.last.get(workspace.root);
  }

  publish(workspace: AcadusWorkspace, result: CompilationResult): void {
    this.last.set(workspace.root, result);
    for (const listener of [...this.listeners]) {
      try {
        listener(workspace, result);
      } catch (error) {
        workspace.platform.log.warn(
          `A compile listener failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}

/** The one hub of the extension host. */
export const compileHub = new CompileHub();

/**
 * `registration` with the compilation service wrapped so that each result goes to `hub`. The instance's
 * `compileFile` is the single path every compile takes, so wrapping it covers all callers.
 */
export function observingCompilation(
  registration: ServiceRegistration,
  hub: CompileHub = compileHub,
): ServiceRegistration {
  return (registry) =>
    registration({
      register: <T>(key: ServiceKey<T>, factory: (workspace: AcadusWorkspace) => T) => {
        if (key.id !== LaTeXCompilationServiceKey.id) {
          registry.register(key, factory);
          return;
        }
        registry.register(key, (workspace) => {
          const service = factory(workspace) as unknown as {
            compileFile: (...args: unknown[]) => Promise<CompilationResult>;
          };
          const original = service.compileFile.bind(service);
          service.compileFile = async (...args: unknown[]) => {
            const result = await original(...args);
            hub.publish(workspace, result);
            return result;
          };
          return service as T;
        });
      },
    });
}
