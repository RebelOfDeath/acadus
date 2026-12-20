import { ExecutionServiceKey } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { ACADUS_EXP_INSTALL_COMMAND, AcadusExpKey } from '../exp/AcadusExpCli';
import { TargetCatalogKey } from '../exp/TargetCatalog';
import { requireAcadusProject, toolError } from './support';

/** Kotlin: `TargetInfo`. */
export interface TargetInfo {
  name: string;
  valid: boolean;
  default: boolean;
  host: string;
  scheduler: string;
  environment: string;
  problems: string[];
}

/** Kotlin: `TargetsReport`. */
export interface TargetsReport {
  /** `acadus-exp` or `built-in`: the project's runner. */
  runner: string;
  targets: TargetInfo[];
  defaultTarget: string | null;
  problems: string[];
  /** Why the list is empty: the built-in runner has no targets, or acadus-exp is missing or did not answer. */
  note: string | null;
}

/** Kotlin: `TargetCheckInfo`. */
export interface TargetCheckInfo {
  check: string;
  status: string;
  message: string;
}

/** Kotlin: `TargetCheckReport`. */
export interface TargetCheckReport {
  target: string;
  ok: boolean;
  failed: number;
  warnings: number;
  checks: TargetCheckInfo[];
}

/** Targets and their checks over C5's `TargetCatalog`. Kotlin: `RunnerOps`. */
export class RunnerOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private runner(): 'acadus-exp' | 'built-in' {
    return this.workspace.get(ExecutionServiceKey).runnerKind();
  }

  async targets(): Promise<TargetsReport> {
    await requireAcadusProject(this.workspace);
    const runner = this.runner();
    if (runner !== 'acadus-exp') {
      return {
        runner,
        targets: [],
        defaultTarget: null,
        problems: [],
        note: 'The built-in runner runs on this machine only and has no targets. Select acadus-exp in the VS Code setting acadus.runner.kind for targets.',
      };
    }
    const list = await this.workspace.get(TargetCatalogKey).list();
    if (list.error !== undefined && list.error !== null) {
      return { runner, targets: [], defaultTarget: null, problems: [], note: list.error };
    }
    return {
      runner,
      targets: list.targets.map((t) => ({
        name: t.name,
        valid: t.valid,
        default: t.isDefault,
        host: t.host,
        scheduler: t.scheduler,
        environment: t.env,
        problems: t.problems,
      })),
      defaultTarget: list.default,
      problems: list.problems,
      note: list.targets.every((t) => t.implicit)
        ? 'No targets are configured; acadus-exp uses an implicit local target.'
        : null,
    };
  }

  async checkTarget(name: string | null): Promise<TargetCheckReport> {
    await requireAcadusProject(this.workspace);
    if (this.runner() !== 'acadus-exp') {
      toolError(
        'Targets need the acadus-exp runner, and this project uses the built-in runner (VS Code setting acadus.runner.kind).',
      );
    }
    if ((await this.workspace.get(AcadusExpKey).resolve()) === undefined) {
      toolError(`acadus-exp was not found. Install it with: ${ACADUS_EXP_INSTALL_COMMAND}`);
    }
    const trimmed = name !== null && name.trim() !== '' ? name : null;
    const result = await this.workspace.get(TargetCatalogKey).check(trimmed);
    if (result.error !== undefined && result.error !== null) {
      toolError(`The target check did not run: ${result.error}`);
    }
    return {
      target: result.target,
      ok: result.failed === 0,
      failed: result.failed,
      warnings: result.warnings,
      checks: result.checks.map((c) => ({ check: c.check, status: c.status, message: c.message })),
    };
  }
}
