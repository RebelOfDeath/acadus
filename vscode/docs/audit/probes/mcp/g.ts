/* eslint-disable */
import { writeFileSync, appendFileSync, readFileSync, mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { startup, log, TOOLS_JSON, vscode } from './common';
import { resultShapeProblems } from '../../../../packages/core/test/ops/resultShape';
import { FakeAcadusKb, FakeAgentEngine } from '@acadus/core/testing';
import { AgentEngineRegistryKey } from '@acadus/core';

const IDEA = 'idea-trust-probe-l5hip2';
export async function run() {
  process.env['ACADUS_MCP_TOOLS_JSON'] = TOOLS_JSON;
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'g-'));
  const fake = await FakeAcadusKb.create(path.join(scratch, 'tool'), { version: '2.1.0', contribute: true });
  const cfg = vscode.workspace.getConfiguration('acadus');
  await cfg.update('knowledgeBase.executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);
  await cfg.update('implementation.worktreeRoot', path.join(scratch, 'worktrees'), vscode.ConfigurationTarget.Workspace);
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  const engine = new FakeAgentEngine();
  ws.get(AgentEngineRegistryKey).register(engine);
  const out = '/tmp/audit-mcp/g-out.txt';
  writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 3500)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 100), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', r.isError ? r.text.slice(0, 220) : '');
    return r;
  }
  const modals = () => s.window.messages.filter((m: any) => m.modal);
  const asked = (label: string) => log('modals', label, modals().length, JSON.stringify(modals().map((m: any) => [m.message, (m.detail ?? '').slice(0, 220)])));
  async function gate(name: string, args: Record<string, unknown>, note = '') {
    s.window.messages.length = 0; s.setAnswer('Deny');
    const d = await t(name, args, note + ' deny'); asked(name + ' deny');
    s.window.messages.length = 0; s.setAnswer('Allow');
    const a = await t(name, args, note + ' allow'); asked(name + ' allow');
    return { d, a };
  }
  engine.reply(JSON.stringify({ title: 'Probe', brief: 'Measure it.', approach: 'Add a probe script.', acceptance_criteria: ['Producer `probe` declares tests.'], smoke: { producer: 'probe' }, out_of_scope: ['The manuscript'] }));
  s.window.messages.length = 0;
  const planned = await t('acadus_plan_idea', { ideaId: IDEA });
  asked('plan_idea');
  await t('acadus_plan_idea', { ideaId: 'idea-missing-aaaaaa' }, 'missing');
  const planId = planned.json?.planId ?? planned.json?.id;
  log('planId', planId, 'plan file', existsSync(path.join(ws.root, '.acadus', 'plans', planId + '.md')));
  await t('acadus_plans');
  await t('acadus_plans', { status: 'draft' });
  await t('acadus_plans', { status: 'bogus' });
  await gate('acadus_implement_plan', { planId }, 'draft plan');
  await gate('acadus_approve_plan', { planId });
  await t('acadus_approve_plan', { planId: 'plan-nope-abcdef' });
  await t('acadus_plans', { status: 'approved' });
  engine.behavior = async (job: any, handle: any) => {
    const wt = job.workspace;
    const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e.test', ...a], { cwd: wt, stdio: 'ignore' });
    writeFileSync(path.join(wt, 'scripts', 'probe.py'), "import json,os\nos.makedirs('out',exist_ok=True)\njson.dump({'p':1},open('out/p.json','w'))\n");
    const mp = path.join(wt, '.acadus', 'manifest.yaml');
    writeFileSync(mp, readFileSync(mp, 'utf8') + `  - id: probe\n    script: scripts/probe.py\n    artifacts:\n      - {id: probe_p, kind: value, path: out/p.json, selector: "$.p"}\n    tests:\n      - {idea: ${IDEA}, version: 2}\n`);
    g('add', '-A'); g('commit', '-q', '-m', 'Add the probe producer');
    handle.complete({ status: 'succeeded', text: JSON.stringify({ summary: 'Built the probe', deviations: [], assumptions_changed: ['A changed'], hard: [], revised_statement: '' }) });
  };
  const impl = await gate('acadus_implement_plan', { planId, commitPlan: true });
  log('implement result', impl.a.text.slice(0, 600));
  await t('acadus_review_implementation', { planId });
  await t('acadus_implementation_feedback', { planId }, 'confirm false');
  s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_implementation_feedback', { planId, confirm: true }, 'confirm true deny'); asked('feedback deny');
  s.window.messages.length = 0; s.setAnswer('Allow');
  await t('acadus_implementation_feedback', { planId, confirm: true }, 'confirm true allow'); asked('feedback allow');
  log('proposals', JSON.stringify(await fake.proposalCalls()));
  await t('acadus_mark_plan_implemented', { planId }, 'not merged');
  await t('acadus_mark_plan_implemented', { planId, force: true }, 'force');
  await t('acadus_plans', { status: 'implemented' });
  await s.setBrave(true); s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_approve_plan', { planId }, 'brave'); asked('brave approve');
  await s.setBrave(undefined);
  await s.close();
}
