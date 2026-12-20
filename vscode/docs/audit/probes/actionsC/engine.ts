import * as vscode from 'vscode';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { boot, say } from './common';

export async function run(): Promise<void> {
  const { shell, window } = await boot();
  const workspace = shell.workspaces.list()[0]!;
  const settings = workspace.platform.settings;
  const dir = path.join(os.tmpdir(), `acadus-auditC-claude2-${process.pid}`);
  await mkdir(dir, { recursive: true });
  const fake = path.join(dir, 'claude');
  await writeFile(fake, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.99 (Claude Code)"; exit 0; fi\necho \'{"type":"result","subtype":"success","is_error":false,"result":"OK","session_id":"s","total_cost_usd":0,"usage":{"input_tokens":1,"output_tokens":1}}\'\nexit 0\n');
  await chmod(fake, 0o755);
  await settings.update('acadus.agents.claudeCli.executablePath', fake, 'workspace');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.agents.checkEngine', 'claude-cli');
  say('ACT-109', 'info', `fake claude (good): ${JSON.stringify(window.messages.at(-1))}`);
}
