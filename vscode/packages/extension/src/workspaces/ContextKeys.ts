import * as vscode from 'vscode';

export type ContextValue = boolean | string | number | readonly string[];

/**
 * Sets context keys for `when` clauses and remembers what it set, so an unchanged value costs nothing. Other
 * workstreams set their own keys through this class (`acadus.caretOnBinding`, `acadus.kbPresent`, ...).
 */
export class ContextKeys {
  private readonly values = new Map<string, string>();

  /** Set a key. Resolves when the editor has it. Repeating the same value does nothing. */
  async set(key: string, value: ContextValue): Promise<void> {
    const signature = JSON.stringify(value);
    if (this.values.get(key) === signature) return;
    this.values.set(key, signature);
    await vscode.commands.executeCommand('setContext', key, value);
  }

  /** The last value set by this class, for tests. */
  get(key: string): unknown {
    const signature = this.values.get(key);
    return signature === undefined ? undefined : JSON.parse(signature);
  }
}
