/* eslint-disable */
import { writeFileSync, appendFileSync, readFileSync, mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startup, log, TOOLS_JSON, vscode } from './common';
import { resultShapeProblems } from '../../../../packages/core/test/ops/resultShape';
import { FakeAgentEngine } from '@acadus/core/testing';
import { AgentEngineRegistryKey } from '@acadus/core';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function run() {
  process.env['ACADUS_MCP_TOOLS_JSON'] = TOOLS_JSON;
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  const engine = new FakeAgentEngine();
  ws.get(AgentEngineRegistryKey).register(engine);
  engine.behavior = (job: any, handle: any) => handle.complete({ status: 'succeeded', text: 'FAKE' });
  const out = '/tmp/audit-mcp/h-out.txt';
  writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 3500)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 100), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', (r.isError || r.protocolError) ? (r.protocolError ?? r.text).slice(0, 260) : '');
    return r;
  }
  const url = s.endpoint().url; const token = s.endpoint().token;
  const post = async (headers: Record<string, string>, body: any = { jsonrpc: '2.0', id: 1, method: 'tools/list' }) => {
    try { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) }); return r.status; } catch (e: any) { return 'fetch error ' + e.message; }
  };
  log('no token', await post({}));
  log('bad token', await post({ authorization: 'Bearer nope' }));
  log('good token', await post({ authorization: 'Bearer ' + token }));
  log('good token + host localhost', await post({ authorization: 'Bearer ' + token, host: 'evil.example' }));
  const g = await fetch(url, { method: 'GET', headers: { authorization: 'Bearer ' + token } }); log('GET', g.status);
  const g2 = await fetch(url.replace('/mcp', '/other'), { method: 'POST', headers: { authorization: 'Bearer ' + token } }); log('wrong path', g2.status);
  // protocol-level argument validation
  await t('acadus_explain_freshness', {}, 'missing required');
  await t('acadus_list_runs', { limit: 'x' }, 'wrong type');
  await t('acadus_list_runs', { limit: 2.5 }, 'non-integer');
  await t('acadus_status', { reindex: 'yes' }, 'bool as string');
  await t('acadus_status', { bogus: 1 }, 'unknown arg');
  await t('acadus_list_artifacts', { producerId: null, staleOnly: null }, 'nulls');
  await t('acadus_nope', {}, 'unknown tool');
  await t('acadus_status', { projectPath: ws.root }, 'projectPath ok');
  await t('acadus_status', { projectPath: ws.root + '/paper' }, 'projectPath inside');
  // secret
  await t('acadus_set_secret', { name: 'ai_api_key', value: 'hunter2-secret' });
  const settingsText = existsSync(ws.root + '/.vscode/settings.json') ? readFileSync(ws.root + '/.vscode/settings.json', 'utf8') : '';
  const conf = readFileSync(ws.root + '/.acadus/acadus.conf', 'utf8');
  log('secret in .vscode/settings.json', settingsText.includes('hunter2'), 'in acadus.conf', conf.includes('hunter2'));
  const stored = await s.ext.exports.shell.platform.secrets?.get?.('acadus.ai.apiKey').catch?.(() => undefined);
  log('secret in SecretStore', stored === 'hunter2-secret');
  await t('acadus_set_secret', { name: 'overleaf_token', value: 'tok' });
  await t('acadus_set_secret', { name: 'overleaf_account_token', value: 'tok2' });
  // regenerate to get rewrites then stale apply
  await s.setBrave(true);
  await t('acadus_regenerate_all_stale', {}, 'brave');
  await s.setBrave(undefined);
  const pend = (await s.call('acadus_list_pending_rewrites')).json.rewrites as any[];
  log('pending', pend.length);
  if (pend.length >= 2) {
    const mainp = ws.root + '/paper/main.tex';
    writeFileSync(mainp, readFileSync(mainp, 'utf8').replace('We train a multi-layer', 'We changed this passage and train a multi-layer'));
    await sleep(500);
    await t('acadus_apply_rewrite', { rewriteId: pend[0].rewriteId }, 'stale (passage edited)');
    await t('acadus_apply_rewrite', { rewriteId: pend[1].rewriteId }, 'not stale');
    await t('acadus_discard_rewrite', { rewriteId: pend[2]?.rewriteId ?? 'rw999' }, 'discard one');
    await t('acadus_list_pending_rewrites');
  }
  // compile and run log text
  const runs = (await s.call('acadus_list_runs')).json.runs;
  const rl = await s.call('acadus_read_run_log', { runId: runs[0].runId });
  log('read_run_log plain text?', rl.json === undefined, JSON.stringify(rl.text.slice(0, 80)));
  // bib conflict
  const bib = ws.root + '/paper/references.bib';
  const btxt = readFileSync(bib, 'utf8');
  writeFileSync(bib, btxt.replace(/title\s*=\s*\{[^}]*\}/, 'title = {EDITED OUTSIDE}'));
  await sleep(800);
  await t('acadus_bib_status', {}, 'after outside edit');
  const st = (await s.call('acadus_bib_status')).json;
  if (st.conflicts?.length) {
    const ck = st.conflicts[0].citeKey ?? st.conflicts[0].key;
    await t('acadus_bib_resolve_conflicts', { resolutions: [{ citeKey: ck, action: 'restore_tracked' }] });
    await t('acadus_bib_status', {}, 'after resolve');
    await t('acadus_bib_resolve_conflicts', { resolutions: [{ citeKey: ck, action: 'bogus' }] }, 'bogus');
  }
  await t('acadus_bib_remove_reference', { citeKey: 'fisher_use_1936' });
  await t('acadus_bib_add_references', { itemKeys: ['NHW3ZR5T'] }, 'real zotero local item (read only)');
  await t('acadus_bib_status');
  await t('acadus_zotero_search', { query: 'adam', libraryId: '0', limit: 2 });
  await t('acadus_zotero_search', { query: 'adam', libraryId: '999999' }, 'bad library');
  // template migration apply
  await s.setAnswer('Allow');
  await t('acadus_prepare_template_migration', { toTemplate: 'acm' });
  await t('acadus_apply_template_migration', { acceptAll: true });
  log('acmart.cls exists', existsSync(ws.root + '/paper/acmart.cls'), 'icml2026.sty exists', existsSync(ws.root + '/paper/icml2026.sty'));
  await t('acadus_list_templates');
  // cancelled while the modal is open
  let release: ((v: string | undefined) => void) | undefined;
  (s.window as any).showMessage = (req: any) => { s.window.messages.push(req); return req.modal ? new Promise((r) => (release = r)) : Promise.resolve(undefined); };
  const c = await s.connect();
  const ac = new AbortController();
  const before = (await s.call('acadus_list_runs')).json.runs.length;
  const p = c.callTool({ name: 'acadus_regenerate', arguments: { producerId: 'eda' } }, undefined, { signal: ac.signal }).catch((e: any) => 'aborted: ' + e.message);
  await sleep(1500);
  log('modal open', s.window.messages.filter((m: any) => m.modal).length);
  ac.abort();
  await sleep(1000);
  release?.('Allow');
  log('call result', JSON.stringify(await p).slice(0, 100));
  await sleep(3000);
  const after = (await s.call('acadus_list_runs')).json.runs.length;
  log('runs before/after cancelled-while-open', before, after);
  await s.close();
}
