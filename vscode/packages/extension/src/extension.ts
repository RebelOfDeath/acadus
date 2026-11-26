import * as vscode from 'vscode';
import { MANIFEST_PATH } from '@acadus/core';

/** What other code (and the integration tests) can read from the extension. */
export interface AcadusApi {
  /** Version from package.json. */
  readonly version: string;
  /** How long `activate` took, in milliseconds. */
  readonly activationMs: number;
  /** Time from the start of the extension host to the end of `activate`, in milliseconds. */
  readonly hostUptimeMs: number;
}

export function activate(context: vscode.ExtensionContext): AcadusApi {
  const started = performance.now();
  const version = String((context.extension.packageJSON as { version: string }).version);

  const log = vscode.window.createOutputChannel('Acadus', { log: true });
  context.subscriptions.push(log);

  context.subscriptions.push(
    vscode.commands.registerCommand('acadus.showVersion', () => {
      log.info(`Acadus ${version}`);
      void vscode.window.showInformationMessage(`Acadus ${version}`);
      return version;
    }),
  );

  const activationMs = Math.round((performance.now() - started) * 100) / 100;
  const hostUptimeMs = Math.round(process.uptime() * 1000);
  log.info(
    `Acadus ${version} activated in ${activationMs} ms, ${hostUptimeMs} ms after the extension host started. ` +
      `It activates on folders that contain ${MANIFEST_PATH}.`,
  );
  return { version, activationMs, hostUptimeMs };
}

export function deactivate(): void {
  // Everything registered in activate is disposed through context.subscriptions.
}
