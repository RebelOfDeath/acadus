/* eslint-disable */
import { writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { startup, log, TOOLS_JSON, vscode } from './common';
import { FakeAgentEngine } from '@acadus/core/testing';
import { AgentEngineRegistryKey } from '@acadus/core';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function run() {
  process.env['ACADUS_MCP_TOOLS_JSON'] = TOOLS_JSON;
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  const engine = new FakeAgentEngine(); ws.get(AgentEngineRegistryKey).register(engine);
  const u = new URL(s.endpoint().url); const token = s.endpoint().token;
  const raw = (headers: Record<string, string>) => new Promise<number>((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: Number(u.port), path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token, ...headers } }, (r) => { r.resume(); resolve(r.statusCode ?? 0); });
    req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
  });
  log('host evil.example', await raw({ host: 'evil.example' }));
  log('host localhost:port', await raw({ host: 'localhost:' + u.port }));
  log('origin', await raw({ origin: 'http://evil.example' }));
  await s.setBrave(true);
  await s.call('acadus_regenerate_all_stale');
  await s.setBrave(undefined);
  const pend = (await s.call('acadus_list_pending_rewrites')).json.rewrites as any[];
  log('pending', pend.length);
  const mainp = ws.root + '/paper/main.tex';
  writeFileSync(mainp, readFileSync(mainp, 'utf8').replace(pend[0].original.slice(0, 30), 'EDITED ' + pend[0].original.slice(0, 30)));
  await sleep(800);
  const r = await s.call('acadus_apply_rewrite', { rewriteId: pend[0].rewriteId });
  log('stale apply', r.isError, r.text);
  log('list after', JSON.stringify((await s.call('acadus_list_pending_rewrites')).json.rewrites.map((x: any) => x.rewriteId)));
  const r2 = await s.call('acadus_discard_rewrite', { rewriteId: 'all' });
  log('discard all', r2.text);
  await s.close();
}
