/* eslint-disable */
// Parity audit C, agents slice: the agent layer inside the running extension (AGT-02, 03, 06, 14, 15, 18, 52).
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { AgentServiceKey, AgentEngineRegistryKey } from '@acadus/core';
import { FakeAgentEngine } from '@acadus/core/testing';
import { RecordingWindow, getExtension, waitFor } from '../../../../packages/extension/test/suite/util';
const out = (k: string, v: unknown) => console.log(`PROBE ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

export async function run(): Promise<void> {
  const ext = getExtension();
  await ext.activate();
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  await waitFor(() => shell.platform.mcp.current() !== undefined, 20000);
  const window = new RecordingWindow();
  shell.platform.window.substitute(window);
  const ws = shell.workspaces.list()[0]!;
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

  // AGT-14 / 02 / 52 through the tool
  const eng = await call('acadus_agent_engines');
  out('AGT-14 engines', eng.json.engines.map((e: any) => e.id + ':' + e.capabilities.join('/')));
  out('AGT-02 default', eng.json.defaultEngine);
  out('AGT-02 roles', eng.json.roles.map((r: any) => `${r.role}=${r.engine}/${r.model ?? ''}/installed=${r.installed ?? r.engineInstalled}`));
  const chk = await call('acadus_agent_engines', { check: true, engine: 'codex-cli' });
  out('AGT-18 codex check via tool', chk.json?.engines?.map((e: any) => [e.id, e.available, e.detail ?? e.reason]) ?? chk.text);
  out('AGT-14 unknown engine', (await call('acadus_agent_engines', { engine: 'nope' })).text);
  const bad = await call('acadus_agent_jobs', { status: 'bogus' });
  out('AGT-52 bad status', bad.text);
  out('AGT-52 bad limit', (await call('acadus_agent_jobs', { limit: 0 })).text);

  // AGT-18 command with a bad codex path
  await vscode.commands.executeCommand('acadus.agents.checkEngine', 'codex-cli');
  out('AGT-18 check command messages', window.messages.map((m) => [m.severity, m.message, m.detail]));
  out('AGT-18 codex path setting untouched', vscode.workspace.getConfiguration('acadus').get('agents.codex.executablePath'));

  // AGT-15: vscode-lm role without a model
  const registry = ws.get(AgentEngineRegistryKey);
  out('AGT-15 registry ids', registry.ids());
  out('AGT-15 selectChatModels', (await vscode.lm.selectChatModels()).length);
  const service = ws.get(AgentServiceKey);
  const guard = async (role: string, want: string) => { const r = await service.resolve(role); out(`resolve ${role}`, r); if (r.engineId !== want) throw new Error(`refusing to run: ${role} resolves to ${r.engineId}`); };
  await guard('rewrite', 'vscode-lm');
  const r1 = await service.run({ role: 'rewrite', kind: 'completion', prompt: 'SECRET PROMPT TEXT 1' } as any);
  out('AGT-15 rewrite role on vscode-lm', r1);

  // AGT-03 / 06 with a fake engine and the API key in the error
  await call('acadus_set_secret', { name: 'ai_api_key', value: 'sk-audit-key-0123456789' });
  const fake = new FakeAgentEngine('fake');
  fake.behavior = (_j, h) => h.complete({ status: 'failed', text: '', error: 'boom with key sk-audit-key-0123456789 inside' });
  registry.register(fake);
  await guard('plan', 'fake');
  const r2 = await service.run({ role: 'plan', kind: 'completion', prompt: 'SECRET PROMPT TEXT 2' } as any);
  out('AGT-06 result', r2);
  const dir = path.join(ws.root, '.acadus', 'agent-jobs');
  const files = await readdir(dir);
  out('AGT-06 files', files);
  for (const f of files) {
    const t = await readFile(path.join(dir, f), 'utf8');
    if (t.includes('"plan"')) out('AGT-06 record plan', t);
    out(`AGT-06 ${f} has prompt text`, t.includes('SECRET PROMPT'));
    out(`AGT-06 ${f} has key`, t.includes('sk-audit-key'));
  }
  const jobs = await call('acadus_agent_jobs');
  out('AGT-52 jobs', { matching: jobs.json.matching, unreadable: jobs.json.unreadable, first: jobs.json.jobs[0] });
  // a record that the Kotlin plugin would write (no nullable keys at all)
  await writeFile(path.join(dir, 'rewrite-20260101T010101-abcdef.json'), JSON.stringify({ schema: 'acadus-agent-job/1', id: 'rewrite-20260101T010101-abcdef', role: 'rewrite', kind: 'completion', engine: 'claude-cli', permissionProfile: 'read-only', mcpServers: [], status: 'succeeded', startedAt: '2026-01-01T01:01:01Z', finishedAt: '2026-01-01T01:01:02Z', durationMs: 1000 }, null, 4));
  await writeFile(path.join(dir, 'x.summary.json'), '{"summary":"s"}');
  await writeFile(path.join(dir, 'garbage.json'), 'nope');
  const jobs2 = await call('acadus_agent_jobs', { role: 'rewrite' });
  out('AGT-06 kotlin record listed', { matching: jobs2.json.matching, unreadable: jobs2.json.unreadable, ids: jobs2.json.jobs.map((j: any) => j.id) });
  out('AGT-52 unreadable counts garbage only', (await call('acadus_agent_jobs')).json.unreadable);
}
