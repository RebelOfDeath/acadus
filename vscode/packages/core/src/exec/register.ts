import { ExecutionServiceKey } from '../contracts/services';
import type { ServiceRegistration } from '../contracts/workspace';
import { SmokeBackendsKey } from '../implementation/seams';
import { ExecutionServiceImpl } from './ExecutionServiceImpl';
import { NodeProcessLauncher, type ProcessLauncher } from './ProcessLauncher';
import { SmokeBackendsImpl } from './SmokeBackendsImpl';

export interface ExecRegistrationOptions {
  /** How the built-in runner starts its command. Default: `node:child_process` with the output redirected to files. */
  launcher?: ProcessLauncher;
}

/**
 * Registers the execution service (the runner chosen from the setting) and the seam the implementation flow uses for its
 * smoke runs. The acadus-exp runner needs {@link createExpRegistration} (`exp/register.ts`) too, and the built-in runner needs the
 * record, run format and git services of C1.
 */
export function createExecRegistration(options: ExecRegistrationOptions = {}): ServiceRegistration {
  return (registry) => {
    registry.register(ExecutionServiceKey, (workspace) => {
      const { process, env } = workspace.platform;
      const launcher =
        options.launcher ?? new NodeProcessLauncher(env, (name) => process.findExecutable(name));
      return new ExecutionServiceImpl(workspace, launcher);
    });
    registry.register(SmokeBackendsKey, (workspace) => new SmokeBackendsImpl(workspace));
  };
}

/** {@link createExecRegistration} with the default launcher. */
export const registerExecServices: ServiceRegistration = createExecRegistration();
