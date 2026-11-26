import type * as vscode from 'vscode';
import type { Hints } from './runs/RunsController';

/**
 * One-time hints (parity item XC-26), recorded by id in the extension's global state, so a hint shows once per
 * install and not again after a reload. The ids are the Kotlin ones (`acadus.gotit.stale`, `acadus.gotit.failedrun`).
 */
export class GlobalStateHints implements Hints {
  constructor(private readonly state: vscode.Memento) {}

  takeOnce(id: string): boolean {
    const key = `acadus.hint.${id}`;
    if (this.state.get<boolean>(key) === true) return false;
    void this.state.update(key, true);
    return true;
  }
}
