/* eslint-disable */
// AGT-23: aborting an MCP call in the middle of a compile must end the child process.
import { execFile } from 'node:child_process';
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getExtension, waitFor } from '../../../../packages/extension/test/suite/util';
const out = (k: string, v: unknown) => console.log(`PROBE ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const pg = () => new Promise<string>((res) => execFile('pgrep', ['-fl', '^(perl .*latexmk|pdflatex|xelatex|lualatex|bibtex|biber)'], (_e, so) => res(so.trim() || 'none')));
export async function run(): Promise<void> {
  const ext = getExtension();
  await ext.activate();
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  await waitFor(() => shell.platform.mcp.current() !== undefined, 20000);
  const ep = shell.platform.mcp.current()!;
  const t0 = Date.now();
  const ev: string[] = [];
  for (const n of ['compileStarted','compileFinished'] as const) (shell.workspaces.list()[0]!.platform.events as any).on(n, (p: any) => ev.push(`${n}@${Date.now()-t0}ms ${JSON.stringify(p).slice(0,80)}`));
  out('before', await pg());
  const c = new Client({ name: 'audit', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(ep.url), { requestInit: { headers: { Authorization: `Bearer ${ep.token}` } } }));
  const ac = new AbortController();
  const p = c.callTool({ name: 'acadus_compile_manuscript', arguments: {} }, undefined, { signal: ac.signal }).then(() => 'finished', (e) => 'aborted:' + String(e).slice(0, 50));
  await new Promise((r) => setTimeout(r, 1500));
  out('during (1.5s)', await pg());
  ac.abort();
  out('call result', await p);
  for (const s of [500, 1500, 3000, 6000]) {
    await new Promise((r) => setTimeout(r, s === 500 ? 500 : s - (s === 1500 ? 500 : s === 3000 ? 1500 : 3000)));
    out(`after abort +${s}ms`, await pg());
  }
  out('events', ev);
  // compile again: is a second compile refused as already running?
  const r2: any = await c.callTool({ name: 'acadus_compile_manuscript', arguments: {} });
  out('second compile', (r2.content[0].text as string).slice(0, 200));
}
