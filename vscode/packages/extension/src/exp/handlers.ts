import * as vscode from 'vscode';
import {
  AcadusExpInstallerKey,
  AcadusExpKey,
  describeFound,
  type AcadusWorkspace,
} from '@acadus/core';
import { notAvailableMessage } from '../commands/CommandRegistry';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';

async function workspaceWith<T>(
  shell: AcadusShell,
  argument: unknown,
  title: string,
  pick: (workspace: AcadusWorkspace) => T | undefined,
): Promise<{ workspace: AcadusWorkspace; service: T } | undefined> {
  const workspace = await targetWorkspace(shell, argument, { allowUntracked: true });
  if (!workspace) return undefined;
  const service = pick(workspace);
  if (service === undefined) {
    await shell.platform.prompts.notify({ level: 'info', message: notAvailableMessage(title) });
    return undefined;
  }
  return { workspace, service };
}

/**
 * Install acadus-exp with `uv tool install` (ACT-87, ACT-112, XC-09, RUN-29). The service asks first, runs
 * under a cancellable progress and reports; without uv its notification offers `Copy command`, which writes
 * the clipboard here. Nothing changes a setting.
 */
async function installAcadusExp(shell: AcadusShell, argument?: unknown): Promise<void> {
  const found = await workspaceWith(shell, argument, 'Acadus: Install acadus-exp', (w) =>
    w.tryGet(AcadusExpInstallerKey),
  );
  if (!found) return;
  await found.service.install({
    copyCommand: async (command) => {
      await vscode.env.clipboard.writeText(command);
    },
  });
}

/**
 * Detect acadus-exp (RUN-02): every executable found with where it was found (configured, PATH, uv tool,
 * project venv), and its version.
 */
async function detectAcadusExp(shell: AcadusShell, argument?: unknown): Promise<void> {
  const found = await workspaceWith(shell, argument, 'Acadus: Detect acadus-exp', (w) =>
    w.tryGet(AcadusExpKey),
  );
  if (!found) return;
  const { workspace, service } = found;
  const configured = workspace.platform.settings.get('acadus.runner.acadusExpExecutable');
  const all = await shell.platform.prompts.withProgress(
    { title: 'Looking for acadus-exp', location: 'window', cancellable: false },
    () => service.detect(configured),
  );
  if (all.length === 0) {
    await shell.platform.prompts
      .notify({
        level: 'warning',
        message: 'acadus-exp was not found',
        detail:
          'Looked at the configured path, PATH, ~/.local/bin and the project .venv. Run Acadus: Install acadus-exp.',
        actions: [{ id: 'install', label: 'Install acadus-exp' }],
      })
      .then(async (answer) => {
        if (answer === 'install') await shell.commands.run('acadus.installAcadusExp', []);
      });
    return;
  }
  const lines: string[] = [];
  for (const entry of all) {
    const version = await workspace.platform.process.run({
      argv: [entry.path, '--version'],
      timeoutMs: 20_000,
    });
    const text = version.stdout.trim().split(/\r?\n/)[0] ?? '';
    lines.push(`${describeFound(entry)}${text !== '' ? `: ${text}` : ''}`);
  }
  await shell.platform.prompts.notify({
    level: 'info',
    message: `Found ${all.length} acadus-exp executable${all.length === 1 ? '' : 's'}`,
    detail: lines.join('\n'),
  });
}

export const expHandlers = {
  'acadus.installAcadusExp': installAcadusExp,
  'acadus.detectAcadusExp': detectAcadusExp,
} as const;
