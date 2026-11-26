import path from 'node:path';
import type { Operation } from '../contracts/progress';
import type { NotifyOptions } from '../contracts/prompts';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import { kotlinLines } from '../runformat/kotlinText';
import {
  ACADUS_EXP_INSTALL_COMMAND,
  ACADUS_EXP_INSTALL_URL,
  AcadusExpKey,
  type FoundExecutable,
} from './AcadusExpCli';

/** What `uv tool install` did. Kotlin: `AcadusExpInstaller.Outcome`. */
export interface InstallOutcome {
  readonly exitCode: number;
  /** What uv printed, standard output and standard error together, trimmed lines in the order they came. */
  readonly output: string;
  readonly timedOut: boolean;
  /** Exit code 0 and no time-out. */
  readonly ok: boolean;
}

export type InstallReport =
  /** The person declined the confirmation, or cancelled before it started; nothing ran. */
  | { readonly status: 'declined' }
  /** uv is not installed: nothing ran, and a notification shows the command. `notification` resolves when it closes. */
  | {
      readonly status: 'no-uv';
      readonly command: string;
      readonly notification: Promise<string | undefined>;
    }
  | {
      readonly status: 'installed';
      readonly outcome: InstallOutcome;
      readonly found: FoundExecutable | undefined;
    }
  | { readonly status: 'failed'; readonly outcome: InstallOutcome };

export interface InstallOptions {
  /** Ask first (default true): the install runs a command that fetches code from GitHub. */
  confirm?: boolean;
  /** Called when the person clicks "Copy command" in the no-uv notification (the shell writes the clipboard). */
  copyCommand?: (command: string) => void | Promise<void>;
}

/**
 * Installs acadus-exp with `uv tool install` when uv is available, in a cancellable progress whose output goes to its detail
 * line and, at the end, to a notification. Without uv a notification shows {@link ACADUS_EXP_INSTALL_COMMAND} instead. It
 * never changes a setting. Kotlin: `adapters/exp/AcadusExpInstaller.kt` and the install notifications of
 * `ui/AcadusNotifications.kt` (XC-09, RUN-29). The notification that offers the install when acadus-exp is missing (RUN-30)
 * belongs to the shell, which calls {@link AcadusExpInstaller.install} from its action.
 */
export interface AcadusExpInstaller {
  /** uv on the login shell's `PATH`, then where its installer puts it (`~/.local/bin`, `~/.cargo/bin`). */
  findUv(): Promise<string | undefined>;
  /** Runs `uv tool install` and returns what it printed; `onLine` sees each line as it comes. Never rejects. */
  runInstall(
    uv: string,
    operation: Operation,
    onLine?: (line: string) => void,
  ): Promise<InstallOutcome>;
  /** The whole flow: confirm, find uv, install under a progress, and notify. */
  install(options?: InstallOptions): Promise<InstallReport>;
}
export const AcadusExpInstallerKey = serviceKey<AcadusExpInstaller>('acadus.exp.installer');

const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const NO_UV_ACTION = 'copy-command';

export class AcadusExpInstallerImpl implements AcadusExpInstaller {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get platform() {
    return this.workspace.platform;
  }

  async findUv(): Promise<string | undefined> {
    const { process, env } = this.platform;
    const onPath = await process.findExecutable('uv');
    if (onPath !== undefined) return onPath;
    for (const relative of [path.join('.local', 'bin', 'uv'), path.join('.cargo', 'bin', 'uv')]) {
      const found = await process.findExecutable(path.join(env.homeDir, relative));
      if (found !== undefined) return found;
    }
    return undefined;
  }

  async runInstall(
    uv: string,
    operation: Operation,
    onLine: (line: string) => void = () => {},
  ): Promise<InstallOutcome> {
    const lines: string[] = [];
    const collect = (line: string): void => {
      const trimmed = line.trim();
      if (trimmed.length === 0) return;
      lines.push(trimmed);
      onLine(trimmed);
    };
    const result = await this.platform.process.run({
      argv: [uv, 'tool', 'install', ACADUS_EXP_INSTALL_URL],
      timeoutMs: INSTALL_TIMEOUT_MS,
      token: operation.token,
      onStdoutLine: collect,
      onStderrLine: collect,
    });
    if (result.startError !== undefined) {
      const text = `uv could not start: ${result.startError.message}`;
      return { exitCode: -1, output: text, timedOut: false, ok: false };
    }
    const exitCode = result.exitCode ?? -1;
    return {
      exitCode,
      output: lines.join('\n'),
      timedOut: result.timedOut,
      ok: exitCode === 0 && !result.timedOut && !result.cancelled,
    };
  }

  async install(options: InstallOptions = {}): Promise<InstallReport> {
    const { prompts } = this.platform;
    const uv = await this.findUv();
    if (uv === undefined) {
      const notification = prompts
        .notify({
          level: 'warning',
          message: 'uv was not found',
          detail: `Install uv (https://docs.astral.sh/uv/), then run:\n${ACADUS_EXP_INSTALL_COMMAND}`,
          actions: [{ id: NO_UV_ACTION, label: 'Copy command' }],
        })
        .then(async (choice) => {
          if (choice === NO_UV_ACTION) await options.copyCommand?.(ACADUS_EXP_INSTALL_COMMAND);
          return choice;
        });
      return { status: 'no-uv', command: ACADUS_EXP_INSTALL_COMMAND, notification };
    }
    if (options.confirm !== false) {
      const yes = await prompts.confirm({
        title: 'Install acadus-exp',
        message: 'Install acadus-exp with uv?',
        detail: `This runs ${ACADUS_EXP_INSTALL_COMMAND} on this machine. It downloads code from GitHub. No setting changes.`,
        level: 'danger',
        confirmLabel: 'Install',
      });
      if (!yes) return { status: 'declined' };
    }
    const outcome = await prompts.withProgress(
      { title: 'Installing acadus-exp', cancellable: true },
      async (operation) => {
        operation.progress.report({ message: 'uv tool install acadus-exp' });
        return this.runInstall(uv, operation, (line) =>
          operation.progress.report({ detail: line.slice(0, 120) }),
        );
      },
    );
    return this.report(outcome);
  }

  /** Shows a notification nobody waits for; a failure to show it is logged. */
  private show(options: NotifyOptions): void {
    this.platform.prompts.notify(options).catch((error: unknown) => {
      this.platform.log.warn(`Could not show a notification: ${String(error)}`);
    });
  }

  /** The notification for an outcome (RUN-30, XC-09). Kotlin: `notifyAcadusExpInstalled`. */
  private async report(outcome: InstallOutcome): Promise<InstallReport> {
    if (outcome.ok) {
      const found = await this.workspace.get(AcadusExpKey).resolve();
      this.show({
        level: 'info',
        message: 'acadus-exp installed',
        detail:
          found !== undefined
            ? `Found at ${found.path}.`
            : 'The install finished, but the extension still does not find acadus-exp. Set its path in the Acadus settings (acadus.runner.acadusExpExecutable).',
      });
      return { status: 'installed', outcome, found };
    }
    const tail = kotlinLines(outcome.output).slice(-8).join('\n');
    this.show({
      level: 'error',
      message: 'Installing acadus-exp failed',
      detail: `${outcome.timedOut ? 'uv did not finish in time.\n' : ''}${tail}\nCommand: ${ACADUS_EXP_INSTALL_COMMAND}`,
    });
    return { status: 'failed', outcome };
  }
}
