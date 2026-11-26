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
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'j-'));
  const fake = await FakeAcadusKb.create(path.join(scratch, 'tool'), { version: '2.1.0', contribute: true });
  const cfg = vscode.workspace.getConfiguration('acadus');
  await cfg.update('knowledgeBase.executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);
  const s = await startup();
  const ws = s.ext.exports.shell.workspaces.list()[0];
  ws.get(AgentEngineRegistryKey).register(new FakeAgentEngine());
  const out = '/tmp/audit-mcp/j-out.txt'; writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 3000)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 100), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', (r.isError || r.protocolError) ? (r.protocolError ?? r.text).slice(0, 260) : '');
    return r;
  }
  s.setAnswer('Allow');
  // upstream
  const toml = ws.root + '/literature/acadus-kb.toml';
  writeFileSync(toml, readFileSync(toml, 'utf8') + '\n[[upstreams]]\nname = "lab"\nurl = "https://kb.example.org/kb/lab"\ntoken_env = "ACADUS_PAT_KB_EXAMPLE_ORG"\n');
  await sleep(600);
  await t('acadus_kb_status');
  await t('acadus_kb_pull', {});
  await t('acadus_kb_pull', { name: 'lab' });
  await t('acadus_kb_pull', { name: 'nope' });
  await t('acadus_kb_contribute', { kind: 'paper', id: 'lovelace2024', upstream: 'lab' });
  await t('acadus_kb_contribute', { kind: 'bogus', id: 'x', upstream: 'lab' });
  await t('acadus_kb_open', { kind: 'paper', id: 'lovelace2024', subscription: 'lab' });
  // figure binding and env
  const mainp = ws.root + '/paper/main.tex';
  writeFileSync(mainp, readFileSync(mainp, 'utf8').replace('\\end{document}', '\\includegraphics{figures/new.pdf}\n\\end{document}'));
  await sleep(600);
  const lines = readFileSync(mainp, 'utf8').split('\n'); const ln = lines.findIndex((l) => l.includes('figures/new.pdf')) + 1;
  await t('acadus_declare_artifact', { script: 'scripts/eda.py', artifactId: 'new_fig', kind: 'figure', path: 'figures/new.pdf', producerId: 'eda' });
  await t('acadus_bind_figure', { texFile: 'paper/main.tex', line: ln, artifactId: 'new_fig' });
  log('main.tex line', JSON.stringify(readFileSync(mainp, 'utf8').split('\n').slice(ln - 2, ln + 1)));
  await t('acadus_list_bindings');
  await t('acadus_check_environment', { includeClaudeCli: true, includeZotero: false });
  await t('acadus_initialize_project', { manuscriptRoot: 'paper2', template: 'plain', createExampleProducer: false, initGit: false, appendRequirements: false, gitignoreArtifacts: false });
  await t('acadus_initialize_project', { manuscriptRoot: 'paper2', template: 'nope' }, 'bad template');
  await t('acadus_initialize_project', { manuscriptRoot: '../x' }, 'bad root');
  await t('acadus_status');
  await s.close();
}
