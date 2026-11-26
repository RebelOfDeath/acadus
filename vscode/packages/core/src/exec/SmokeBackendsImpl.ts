import type { ProducerRunner } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { AcadusExpRunner } from '../exp/AcadusExpRunner';
import type { SmokeBackends } from '../implementation/seams';
import type { Producer } from '../model/provenance';
import { interpreterLocatorOf } from './interpreter';
import { resolveSettings } from '../contracts/resolveSettings';

/**
 * What the implementation flow's smoke run needs from the runners (`implementation/seams.ts`): the runner kind from the
 * settings, an acadus-exp runner rooted at a worktree, and the project's interpreter for a producer. The acadus-exp runner of
 * a worktree uses the same executable resolution as every other run, and answers with the missing-program result when
 * acadus-exp is not installed. Kotlin: `ExecutionService.runnerKind`, `AcadusExpRunner(project, root)` and
 * `ExecutionService.configuredInterpreter`.
 */
export class SmokeBackendsImpl implements SmokeBackends {
  constructor(private readonly workspace: AcadusWorkspace) {}

  runnerKind(): 'acadus-exp' | 'built-in' {
    const { settings } = this.workspace.platform;
    return resolveSettings((key) => settings.get(key)).runner;
  }

  acadusExpRunner(root: string): ProducerRunner {
    return new AcadusExpRunner(this.workspace, root);
  }

  projectInterpreter(producer: Producer): Promise<string | undefined> {
    return interpreterLocatorOf(this.workspace).locate(producer);
  }
}
