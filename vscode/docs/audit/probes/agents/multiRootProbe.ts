/* eslint-disable */
// AGT-22 on the real server: two Acadus folders in one window.
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getExtension, waitFor } from '../../../../packages/extension/test/suite/util';
const out = (k: string, v: unknown) => console.log(`PROBE ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
export async function run(): Promise<void> {
  const ext = getExtension();
  await ext.activate();
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  await waitFor(() => shell.platform.mcp.current() !== undefined, 20000);
  await waitFor(() => shell.workspaces.list().length === 2, 20000);
  const ep = shell.platform.mcp.current()!;
  const call = async (name: string, args: any = {}) => {
    const c = new Client({ name: 'audit', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(ep.url), { requestInit: { headers: { Authorization: `Bearer ${ep.token}` } } }));
    const r: any = await c.callTool({ name, arguments: args });
    await c.close();
    const text = r.content[0].text as string;
    let json: any; try { json = JSON.parse(text); } catch {}
    return { isError: r.isError === true, text, json };
  };
  const roots = shell.workspaces.list().map((w) => w.root);
  out('roots', roots);
  const none = await call('acadus_status');
  out('status without projectPath', { isError: none.isError, text: none.text });
  for (const r of roots) {
    const s = await call('acadus_status', { projectPath: r + '/scripts' });
    out('status with projectPath ' + r, { isError: s.isError, producerCount: s.json?.producerCount, artifactCount: s.json?.artifactCount, manuscript: s.json?.manuscriptRoot });
  }
  out('relative projectPath', (await call('acadus_status', { projectPath: 'scripts' })).text);
  // with an open editor in the second folder, no projectPath is needed
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(roots[1] + '/paper/main.tex'));
  await vscode.window.showTextDocument(doc);
  const viaEditor = await call('acadus_status');
  out('status with active editor in second folder', { isError: viaEditor.isError, text: viaEditor.isError ? viaEditor.text : 'ok', root: viaEditor.json?.baseDir ?? viaEditor.json?.projectRoot });
}
