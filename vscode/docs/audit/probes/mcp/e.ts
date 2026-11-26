/* eslint-disable */
import { writeFileSync, appendFileSync, readFileSync, mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startup, log, TOOLS_JSON, vscode } from './common';
import { resultShapeProblems } from '../../../../packages/core/test/ops/resultShape';
import { FakeAcadusKb, FakeAgentEngine } from '@acadus/core/testing';
import { AgentEngineRegistryKey } from '@acadus/core';

const IDEA = 'idea-trust-probe-l5hip2';
export async function run() {
  process.env['ACADUS_MCP_TOOLS_JSON'] = TOOLS_JSON;
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'e-'));
  const claudeDir = path.join(scratch, 'claude'); mkdirSync(claudeDir);
  process.env['CLAUDE_CONFIG_DIR'] = claudeDir;
  const fake = await FakeAcadusKb.create(path.join(scratch, 'tool'), { version: '2.1.0', contribute: true, sessionSeed: true });
  const cfg = vscode.workspace.getConfiguration('acadus');
  await cfg.update('knowledgeBase.executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);
  await cfg.update('implementation.worktreeRoot', path.join(scratch, 'worktrees'), vscode.ConfigurationTarget.Workspace);
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  const engine = new FakeAgentEngine();
  ws.get(AgentEngineRegistryKey).register(engine);
  const out = '/tmp/audit-mcp/e-out.txt';
  writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 2500)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 100), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', r.isError ? r.text.slice(0, 220) : '');
    return r;
  }
  const modals = () => s.window.messages.filter((m: any) => m.modal);
  const asked = (label: string) => log('modals', label, modals().length, JSON.stringify(modals().map((m: any) => [m.message, (m.detail ?? '').slice(0, 160)])));
  async function gate(name: string, args: Record<string, unknown>, note = '') {
    s.window.messages.length = 0; s.setAnswer('Deny');
    const d = await t(name, args, note + ' deny'); asked(name + ' deny');
    s.window.messages.length = 0; s.setAnswer('Allow');
    const a = await t(name, args, note + ' allow'); asked(name + ' allow');
    return { d, a };
  }
  // ---- knowledge base
  await t('acadus_kb_status');
  await gate('acadus_kb_create', {}, 'already exists');
  await gate('acadus_kb_link', { path: 'literature' });
  await t('acadus_kb_link', { path: '/nonexistent' }, 'bad path');
  await gate('acadus_kb_connect_agents', {});
  log('claude config', existsSync(path.join(claudeDir, '.claude.json')), ws.root + '/.mcp.json exists', existsSync(path.join(ws.root, '.mcp.json')));
  await t('acadus_kb_status', {}, 'after connect');
  await t('acadus_kb_open', { kind: 'paper', id: 'lovelace2024' });
  await t('acadus_kb_open', { kind: 'bogus' });
  await t('acadus_kb_open', {}, 'default view');
  await gate('acadus_kb_pull', {});
  await gate('acadus_kb_contribute', { kind: 'paper', id: 'x', upstream: 'nope' });
  await t('acadus_kb_plan_sync');
  await gate('acadus_kb_sync', {});
  await gate('acadus_kb_sync', { budgetUsd: 99 }, 'over budget');
  await t('acadus_kb_plan_add', { items: ['10.1000/xyz'] });
  await t('acadus_kb_plan_add', { items: [] }, 'empty');
  await gate('acadus_kb_add', { items: ['10.1000/xyz'] });
  await t('acadus_kb_status', {}, 'end');
  log('kb calls', JSON.stringify((await fake.calls()).map((c) => c.join(' '))));
  // ---- runs, results
  await s.setBrave(true);
  await t('acadus_regenerate_all_stale', {}, 'brave to get runs');
  await s.setBrave(undefined);
  const runs = (await s.call('acadus_list_runs')).json.runs as any[];
  log('runs', runs.length);
  const run = runs[0]?.runId;
  const rec = path.join(ws.root, '.acadus', 'runs', run + '.json');
  const body = JSON.parse(readFileSync(rec, 'utf8'));
  log('record keys', Object.keys(body).join(','));
  await t('acadus_export_run', { runId: run, format: 'acadus-run/1' });
  await gate('acadus_record_result', { runId: run, outcome: 'supports', statement: 'It held.', tests: IDEA + '@2' });
  await t('acadus_record_result', { runId: run, outcome: 'bogus', statement: 'x', tests: IDEA + '@2' }, 'bad outcome');
  await t('acadus_record_result', { runId: run, outcome: 'supports', statement: '## heading' }, 'bad statement');
  const dr = await gate('acadus_discuss_result', { resultId: 'result-fake-nk2cvj' });
  await gate('acadus_discuss_result', { resultId: 'result-fake-nk2cvj', send: true }, 'send');
  log('says', JSON.stringify(await fake.sayCalls()));
  await t('acadus_idea_trajectory', { ideaId: IDEA });
  await t('acadus_idea_trajectory', { ideaId: IDEA, kinds: 'version,plan', limit: 2 });
  await t('acadus_idea_trajectory', { ideaId: IDEA, limit: 1000 }, 'limit too big');
  await t('acadus_idea_trajectory', { ideaId: 'idea-missing-aaaaaa' }, 'missing');
  await t('acadus_idea_trajectory', { ideaId: IDEA, open: true }, 'open');
  // ---- implementation: needs a git repo
  await s.close();
}
