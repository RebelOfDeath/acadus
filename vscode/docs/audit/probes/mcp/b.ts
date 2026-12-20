/* eslint-disable */
import { writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { startup, log, TOOLS_JSON, vscode } from './common';
import { resultShapeProblems } from '../../../../packages/core/test/ops/resultShape';
import { FakeAgentEngine } from '@acadus/core/testing';
import { AgentEngineRegistryKey } from '@acadus/core';

export async function run() {
  process.env['ACADUS_MCP_TOOLS_JSON'] = TOOLS_JSON;
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  const engine = new FakeAgentEngine();
  ws.get(AgentEngineRegistryKey).register(engine);
  engine.behavior = (job: any, handle: any) => { appendFileSync('/tmp/audit-mcp/b-prompts.txt', JSON.stringify({role: job.role, prompt: job.prompt}) + '\n'); handle.complete({ status: 'succeeded', text: 'REPLACED ' + (job.prompt.match(/(⟦[A-Z]\d+⟧|«P\d+»)/g) ?? []).join(' ') }); };
  const out = '/tmp/audit-mcp/b-out.txt';
  writeFileSync(out, ''); writeFileSync('/tmp/audit-mcp/b-prompts.txt', '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 2500)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 80), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', r.isError ? r.text.slice(0, 200) : '');
    return r;
  }
  const modals = () => s.window.messages.filter((m: any) => m.modal).length;
  s.window.messages.length = 0;
  s.setAnswer('Deny');
  await t('acadus_regenerate', { producerId: 'train' }, 'deny');
  log('modals', modals(), JSON.stringify(s.window.messages.map((m: any) => [m.message, m.detail, m.buttons?.map((b: any) => b.title)])));
  await t('acadus_regenerate', { producerId: 'nope' }, 'unknown');
  await t('acadus_regenerate', {}, 'no ids');
  await t('acadus_regenerate', { producerId: 'train', artifactId: 'eda_n_samples' }, 'mismatch');
  s.window.messages.length = 0;
  s.setAnswer('Allow');
  const before = readFileSync(s.root + '/acadus-values.tex', 'utf8');
  const r = await t('acadus_regenerate', { producerId: 'train' }, 'allow');
  log('modals after allow', modals());
  await t('acadus_list_pending_rewrites');
  log('engine jobs', engine.submitted.length);
  await t('acadus_apply_rewrite', { rewriteId: 'rw999' }, 'unknown id');
  await t('acadus_discard_rewrite', { rewriteId: 'rw999' }, 'unknown id');
  await t('acadus_regenerate_all_stale', {}, 'allow');
  await t('acadus_list_pending_rewrites');
  await t('acadus_status');
  await t('acadus_list_runs', { limit: 3 });
  const runs = (await s.call('acadus_list_runs', { limit: 1 })).json.runs;
  if (runs[0]) {
    await t('acadus_read_run_log', { runId: runs[0].runId });
    await t('acadus_read_run_log', { runId: runs[0].runId, stream: 'stderr', maxChars: 50 });
    await t('acadus_read_run_log', { runId: runs[0].runId, stream: 'bogus' });
    await t('acadus_export_run', { runId: runs[0].runId });
    await t('acadus_export_run', { runId: runs[0].runId, format: 'csv' });
  }
  await t('acadus_propagate_from_outputs', { producerId: 'train' });
  await t('acadus_propagate_from_outputs', { producerId: 'nope' });
  const pend = await s.call('acadus_list_pending_rewrites');
  const first = pend.json?.rewrites?.[0];
  if (first) {
    await t('acadus_apply_rewrite', { rewriteId: first.id ?? first.rewriteId, replacementText: 'custom text' }, 'apply first with replacement');
    await t('acadus_discard_rewrite', { rewriteId: 'all' }, 'all');
  }
  await t('acadus_list_pending_rewrites');
  // brave
  await s.setBrave(true);
  s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_regenerate_all_stale', {}, 'brave');
  await t('acadus_check_target', {}, 'brave');
  log('modals brave', modals());
  await s.setBrave(undefined);
  s.window.messages.length = 0;
  await t('acadus_check_target', {}, 'deny');
  log('check_target modals', modals(), JSON.stringify(s.window.messages.map((m: any) => [m.message, m.detail])));
  s.setAnswer('Allow');
  await t('acadus_check_target', {}, 'allow');
  await t('acadus_check_target', { target: 'nope' }, 'allow nope');
  await t('acadus_targets');
  await s.close();
}
