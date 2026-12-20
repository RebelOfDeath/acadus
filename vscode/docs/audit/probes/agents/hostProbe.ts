/* eslint-disable */
// Parity audit C, agents slice: the MCP host of the running extension, from outside.
import * as http from 'node:http';
import { readFile, readdir, mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { RecordingWindow, getExtension, waitFor } from '../../../../packages/extension/test/suite/util';

const out = (k: string, v: unknown) => console.log(`PROBE ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

function raw(url: string, headers: Record<string, string>, method = 'POST', body = '{}') {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      { host: u.hostname, port: u.port, path: u.pathname, method, headers },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

export async function run(): Promise<void> {
  const ext = getExtension();
  await ext.activate();
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  await waitFor(() => shell.platform.mcp.current() !== undefined, 20000);
  const window = new RecordingWindow();
  let answer: 'Allow' | 'Deny' = 'Allow';
  window.answer = (r) => (r.modal ? (r.message.startsWith('Rotate') ? 'Rotate' : answer) : undefined);
  shell.platform.window.substitute(window);
  const ep = () => shell.platform.mcp.current()!;
  const connect = async (token = ep().token) => {
    const c = new Client({ name: 'audit', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(ep().url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return c;
  };
  const call = async (name: string, args: any = {}) => {
    const c = await connect();
    const r: any = await c.callTool({ name, arguments: args });
    const text = r.content[0].text as string;
    let json: any; try { json = JSON.parse(text); } catch {}
    await c.close();
    return { isError: r.isError === true, text, json };
  };

  // AGT-29 raw access control
  const base = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  out('AGT-29 url', ep().url);
  out('AGT-29 no token', (await raw(ep().url, base)).status);
  out('AGT-29 wrong token', (await raw(ep().url, { ...base, authorization: 'Bearer nope' })).status);
  out('AGT-29 origin foreign (token ok)', (await raw(ep().url, { ...base, authorization: `Bearer ${ep().token}`, origin: 'http://evil.example' })).status);
  out('AGT-29 host foreign (token ok)', (await raw(ep().url, { ...base, authorization: `Bearer ${ep().token}`, host: 'evil.example' })).status);
  out('AGT-29 GET', (await raw(ep().url, { authorization: `Bearer ${ep().token}` }, 'GET')).status);
  out('AGT-29 other path', (await raw(ep().url.replace('/mcp', '/x'), { ...base, authorization: `Bearer ${ep().token}` })).status);

  // AGT-20
  const client = await connect();
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  const catalog = JSON.parse(await readFile(path.join(ext.extensionPath, '..', '..', 'docs', 'parity', 'mcp-tools.json'), 'utf8'));
  const cn: string[] = catalog.tools.map((t: any) => t.name);
  out('AGT-20 count', names.length);
  out('AGT-20 unique', new Set(names).size === names.length);
  out('AGT-20 same set', JSON.stringify([...names].sort()) === JSON.stringify([...cn].sort()));
  out('AGT-20 descriptions equal', tools.every((t) => t.description === catalog.tools.find((c: any) => c.name === t.name).description));
  out('AGT-20 record_result required', tools.find((t) => t.name === 'acadus_record_result')!.inputSchema.required);
  out('AGT-20 status props', Object.keys((tools.find((t) => t.name === 'acadus_status')!.inputSchema as any).properties));
  await client.close();

  // AGT-21 messages
  out('AGT-21 unknown producer', (await call('acadus_explain_freshness', { producerId: 'nope' })).text);
  out('AGT-21 unknown kind', (await call('acadus_declare_artifact', { script: 'scripts/eda.py', artifactId: 'a', kind: 'zzz', path: 'out/a.json' })).text);
  out('AGT-21 read_run_log bogus stream', (await call('acadus_read_run_log', { runId: 'x', stream: 'bogus' })).text);

  // AGT-27 paths
  out('AGT-27 detect outside', (await call('acadus_detect_artifacts', { script: '../outside.py' })).text);
  out('AGT-27 run id', (await call('acadus_read_run_log', { runId: '../x' })).text);
  out('AGT-27 bind_figure abs outside', (await call('acadus_bind_figure', { artifactId: 'a', texFile: '/etc/passwd', line: 1 })).text);

  // AGT-28 secrets
  const before = (await call('acadus_get_settings')).json;
  out('AGT-28 secrets before', before.secretsConfigured);
  out('AGT-28 set reply', (await call('acadus_set_secret', { name: 'ai_api_key', value: 'sk-probe-secret-123456789' })).text);
  const after = await call('acadus_get_settings');
  out('AGT-28 secrets after', after.json.secretsConfigured);
  out('AGT-28 key leaked', after.text.includes('sk-probe-secret'));
  out('AGT-28 clear reply', (await call('acadus_set_secret', { name: 'ai_api_key', value: '' })).text);
  out('AGT-28 secrets cleared', (await call('acadus_get_settings')).json.secretsConfigured);
  out('AGT-28 unknown secret', (await call('acadus_set_secret', { name: 'zzz', value: 'x' })).text);

  // AGT-24 / 25 confirmation texts
  window.messages.length = 0;
  answer = 'Deny';
  const d = await call('acadus_update_setting', { key: 'claudeCliExecutablePath', value: '/bin/echo' });
  out('AGT-24 update_setting exe deny', d.text);
  out('AGT-24 modal', window.messages.filter((m) => m.modal).map((m) => [m.message, m.detail, m.buttons.map((b) => b.title)]));
  window.messages.length = 0;
  const nb = await call('acadus_update_setting', { key: 'latexEngine', value: 'pdflatex' });
  out('AGT-24 non exe setting modal count', window.messages.filter((m) => m.modal).length + ' err=' + nb.isError);
  await call('acadus_update_setting', { key: 'latexEngine', value: 'latexmk' });
  window.messages.length = 0;
  const reg = await call('acadus_regenerate_all_stale');
  out('AGT-24 regenerate deny', reg.text);
  out('AGT-24 regenerate modal', window.messages.filter((m) => m.modal).map((m) => [m.message, m.detail, m.buttons.map((b) => b.title)]));
  window.messages.length = 0;
  const cks = await call('acadus_check_target', { target: 'local' });
  out('AGT-24 check_target', cks.text.slice(0, 300) + ' modals=' + window.messages.filter((m) => m.modal).length);
  window.messages.length = 0;
  const push = await call('acadus_overleaf_push');
  out('AGT-24 overleaf_push', push.text.slice(0, 300) + ' modals=' + window.messages.filter((m) => m.modal).length);

  // brave mode scope
  await vscode.workspace.getConfiguration().update('acadus.mcp.braveMode', true, vscode.ConfigurationTarget.Workspace).then(() => out('AGT-25 workspace write', 'accepted'), (e) => out('AGT-25 workspace write', 'rejected: ' + String(e.message).slice(0, 150)));
  const insp = vscode.workspace.getConfiguration().inspect('acadus.mcp.braveMode');
  out('AGT-25 inspect', insp);
  window.messages.length = 0;
  answer = 'Deny';
  const nobrave = await call('acadus_regenerate_all_stale');
  out('AGT-25 workspace true ignored (modal shown)', window.messages.some((m) => m.modal) + ' ' + nobrave.text);
  await vscode.workspace.getConfiguration().update('acadus.mcp.braveMode', undefined, vscode.ConfigurationTarget.Workspace).then(() => {}, () => {});

  // AGT-26 session ids: pending rewrites list
  out('AGT-26 pending', (await call('acadus_list_pending_rewrites')).text);

  // AGT-23 progress and cancel
  window.progress.length = 0;
  answer = 'Allow';
  const t0 = Date.now();
  const comp = await call('acadus_compile_manuscript');
  out('AGT-23 compile', { ms: Date.now() - t0, ok: comp.json?.success, pdf: comp.json?.pdfPath, text: comp.json ? undefined : comp.text.slice(0, 200) });
  out('AGT-23 progress titles', window.progress.map((p) => [p.title, p.cancellable, p.location]));

  // AGT-23 abort kills child: start compile with a slow engine? use abort right after start
  const c2 = await connect();
  const ac = new AbortController();
  const p = c2.callTool({ name: 'acadus_compile_manuscript', arguments: {} }, undefined, { signal: ac.signal }).catch((e) => 'aborted:' + String(e).slice(0, 60));
  setTimeout(() => ac.abort(), 150);
  out('AGT-23 aborted call', await p);
  await new Promise((r) => setTimeout(r, 1500));
  const ps = await new Promise<string>((res) => execFile('pgrep', ['-fl', 'latexmk|pdflatex|xelatex|lualatex'], (_e, so) => res(so)));
  out('AGT-23 leftover latex processes', ps.trim() || 'none');

  // AGT-30 / 31 provider
  out('AGT-31 endpoint', { url: ep().url, tokenLen: ep().token.length });
  const cfg = shell.platform.mcp.serverConfig();
  out('AGT-31 serverConfig', JSON.stringify({ ...cfg, headers: cfg && (cfg as any).headers }).replace(ep().token, '<token>'));

  // rotate
  const old = ep().token;
  await vscode.commands.executeCommand('acadus.mcp.rotateToken');
  await waitFor(() => ep().token !== old, 10000);
  out('AGT-29 old token after rotate', (await raw(ep().url, { ...base, authorization: `Bearer ${old}` })).status);
  out('AGT-29 new token', (await raw(ep().url, { ...base, authorization: `Bearer ${ep().token}` })).status);
}
