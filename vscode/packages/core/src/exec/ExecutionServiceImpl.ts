import type { Operation } from '../contracts/progress';
import { resolveSettings } from '../contracts/resolveSettings';
import { type ExecutionService, type ProducerRunner, type RunRequest } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { ExecutionResult } from '../model/execution';
import type { Producer } from '../model/provenance';
import { AcadusExpRunner } from '../exp/AcadusExpRunner';
import { BuiltInRunner } from './BuiltInRunner';
import { lastTarget } from './lastTargets';
import type { ProcessLauncher } from './ProcessLauncher';

/**
 * Picks the runner from the settings and never falls back from one to the other on its own: when acadus-exp is selected
 * and missing, a run fails with `acadus-exp-missing` and the person decides. Kotlin: `ExecutionService` (RUN-01, RUN-03).
 */
export class ExecutionServiceImpl implements ExecutionService {
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly launcher: ProcessLauncher,
  ) {}

  runnerKind(): 'acadus-exp' | 'built-in' {
    const { settings } = this.workspace.platform;
    return resolveSettings((key) => settings.get(key)).runner;
  }

  runner(): ProducerRunner {
    return this.runnerKind() === 'built-in'
      ? new BuiltInRunner(this.workspace, this.launcher)
      : new AcadusExpRunner(this.workspace);
  }

  /**
   * Runs `producer` through the runner the setting names, on the target last chosen for it (or the producer's or
   * acadus-exp's default). The entry point of propagation; tests replace it. The built-in runner ignores the target.
   */
  runScript(producer: Producer, operation: Operation): Promise<ExecutionResult> {
    const target = lastTarget(this.workspace.platform.state, producer.id);
    return this.runProducer({ producer, target: target ?? null }, operation);
  }

  runProducer(request: RunRequest, operation: Operation): Promise<ExecutionResult> {
    return this.runner().run(request, operation);
  }
}
