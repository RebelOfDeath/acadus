/* eslint-disable */
import { writeFileSync, appendFileSync, readFileSync, mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startup, log, TOOLS_JSON, vscode } from './common';
import { resultShapeProblems } from '../../../../packages/core/test/ops/resultShape';
import { FakeAcadusKb, FakeAgentEngine } from '@acadus/core/testing';
import { AgentEngineRegistryKey } from '@acadus/core';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function run() {
  process.env['ACADUS_MCP_TOOLS_JSON'] = TOOLS_JSON;
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'f-'));
  const fake = await FakeAcadusKb.create(path.join(scratch, 'tool'), { version: '2.1.0', contribute: true });
  const cfg = vscode.workspace.getConfiguration('acadus');
  await cfg.update('knowledgeBase.executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);
  await cfg.update('runner.kind', 'acadus-exp', vscode.ConfigurationTarget.Workspace);
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  const out = '/tmp/audit-mcp/f-out.txt';
  writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 3000)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 100), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', r.isError ? r.text.slice(0, 220) : '');
    return r;
  }
  const modals = () => s.window.messages.filter((m: any) => m.modal);
  const asked = (label: string) => log('modals', label, modals().length, JSON.stringify(modals().map((m: any) => [m.message, (m.detail ?? '').slice(0, 200)])));
  async function gate(name: string, args: Record<string, unknown>, note = '') {
    s.window.messages.length = 0; s.setAnswer('Deny');
    const d = await t(name, args, note + ' deny'); asked(name + ' deny');
    s.window.messages.length = 0; s.setAnswer('Allow');
    const a = await t(name, args, note + ' allow'); asked(name + ' allow');
    return { d, a };
  }
  mkdirSync(path.join(ws.root, '.acadus', 'experiments'), { recursive: true });
  writeFileSync(path.join(ws.root, '.acadus', 'experiments', 'smoke.yaml'), 'id: smoke\ndescription: audit\nproducer: eda\ntests:\n  idea: idea-trust-probe-l5hip2\n  version: 2\nseeds: [0, 1]\nbudget:\n  max_runs: 4\n');
  writeFileSync(path.join(ws.root, '.acadus', 'experiments', 'bad.yaml'), 'id: bad\nproducer: nope\nbudget:\n  max_runs: x\n');
  await t('acadus_targets');
  await gate('acadus_check_target', {}, 'default');
  await t('acadus_experiments');
  await t('acadus_experiment_status', { experimentId: 'smoke' });
  await t('acadus_experiment_status', { experimentId: 'nope' });
  await t('acadus_experiment_compare', { experimentId: 'smoke' }, 'before run');
  await gate('acadus_run_experiment', { experimentId: 'bad' }, 'invalid');
  s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_run_experiment', { experimentId: 'smoke' }, 'deny'); asked('run deny');
  s.window.messages.length = 0; s.setAnswer('Allow');
  await t('acadus_run_experiment', { experimentId: 'smoke' }, 'allow'); asked('run allow');
  for (let i = 0; i < 40; i++) {
    const st = (await s.call('acadus_experiment_status', { experimentId: 'smoke' })).json;
    if (st && st.state !== 'running') break;
    await sleep(1000);
  }
  await t('acadus_experiment_status', { experimentId: 'smoke' }, 'after');
  await t('acadus_experiment_compare', { experimentId: 'smoke' }, 'after');
  await t('acadus_cancel_experiment', { experimentId: 'smoke' }, 'nothing running');
  await t('acadus_cancel_experiment', { experimentId: 'nope' });
  await t('acadus_list_runs', { limit: 5 });
  await gate('acadus_record_experiment_result', { experimentId: 'smoke', outcome: 'supports', statement: 'Held across seeds.' });
  await t('acadus_record_experiment_result', { experimentId: 'smoke', outcome: 'nope', statement: 'x' }, 'bad outcome');
  await s.setBrave(true); s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_run_experiment', { experimentId: 'smoke', rerun: true }, 'brave rerun'); asked('brave');
  await s.setBrave(undefined);
  await new Promise((r) => setTimeout(r, 1000));
  for (let i = 0; i < 40; i++) {
    const st = (await s.call('acadus_experiment_status', { experimentId: 'smoke' })).json;
    if (st && st.state !== 'running') break;
    await sleep(1000);
  }
  log('kb calls', JSON.stringify((await fake.calls()).map((c) => c.slice(3).join(' '))));
  await s.close();
}
