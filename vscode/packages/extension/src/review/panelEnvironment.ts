import type * as vscode from 'vscode';
import type { ControllerEnvironment } from '../views/ViewController';

/** A log that the panels write to. The shell passes its `Acadus` channel; tests and the screenshot harness pass none. */
export interface PanelLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const SILENT: PanelLog = { info: () => {}, warn: () => {}, error: () => {} };

/** What a controller of a panel needs: a log, and a way to run the commands a page asks for. */
export function panelEnvironment(
  commands: Pick<typeof vscode.commands, 'executeCommand'>,
  log: PanelLog = SILENT,
): ControllerEnvironment {
  return {
    log,
    execute: (id, args) => commands.executeCommand(id, ...args),
  };
}
