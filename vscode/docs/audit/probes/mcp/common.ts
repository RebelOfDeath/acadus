/* eslint-disable */
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { RecordingWindow, getExtension, waitFor } from '../../../../packages/extension/test/suite/util';

export { assert, vscode, RecordingWindow, getExtension, waitFor };
export const TOOLS_JSON = '/Users/roham.koohestani/Desktop/JetBrains/acadus/worktrees/acadus-vscode/i2-audit-c/docs/parity/mcp-tools.json';
export const log = (...a: unknown[]) => console.log('PROBE', ...a);

export async function startup() {
  const ext = getExtension();
  await ext.activate();
  await ext.exports.shell.workspaces.ready;
  await waitFor(() => ext.exports.shell.platform.mcp.current() !== undefined, 30_000);
  const window = new RecordingWindow();
  let answer: 'Allow' | 'Deny' = 'Allow';
  window.answer = (r) => (r.modal ? answer : undefined);
  const restore = ext.exports.shell.platform.window.substitute(window);
  const endpoint = () => ext.exports.shell.platform.mcp.current()!;
  const clients: Client[] = [];
  async function connect(): Promise<Client> {
    const c = new Client({ name: 'audit', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(endpoint().url), { requestInit: { headers: { Authorization: `Bearer ${endpoint().token}` } } }));
    clients.push(c);
    return c;
  }
  async function call(name: string, args: Record<string, unknown> = {}) {
    const c = await connect();
    try {
      const r: any = await c.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
      const text = r.content?.[0]?.text ?? '';
      let json: any; try { json = JSON.parse(text); } catch { json = undefined; }
      return { isError: r.isError === true, text, json, protocolError: undefined as string | undefined };
    } catch (e: any) {
      return { isError: true, text: '', json: undefined, protocolError: String(e?.message ?? e) };
    }
  }
  return {
    ext, window, endpoint, connect, call,
    setAnswer: (a: 'Allow' | 'Deny') => { answer = a; },
    setBrave: (v: boolean | undefined) => vscode.workspace.getConfiguration().update('acadus.mcp.braveMode', v, vscode.ConfigurationTarget.Global),
    root: vscode.workspace.workspaceFolders![0]!.uri.fsPath,
    async close() { restore.dispose(); await Promise.allSettled(clients.map((c) => c.close())); },
  };
}
