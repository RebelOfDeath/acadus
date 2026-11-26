/* eslint-disable */
import { writeFileSync, appendFileSync, readFileSync, mkdtempSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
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
  const out = '/tmp/audit-mcp/d-out.txt';
  writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 3000)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 100), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', r.isError ? r.text.slice(0, 220) : '');
    return r;
  }
  const modals = () => s.window.messages.filter((m: any) => m.modal);
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'ovl-'));
  const bare = path.join(scratch, 'remote.git');
  const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e.test', ...a], { cwd, stdio: 'ignore' });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const w1 = path.join(scratch, 'w1'); execFileSync('git', ['clone', '-q', bare, w1], { stdio: 'ignore' });
  g(w1, 'checkout', '-q', '-B', 'main');
  execFileSync('mkdir', ['-p', path.join(w1, 'paper')]); writeFileSync(path.join(w1, 'paper', 'main.tex'), 'REMOTE MAIN\n'); writeFileSync(path.join(w1, 'paper', 'extra.tex'), 'extra\n');
  g(w1, 'add', '-A'); g(w1, 'commit', '-q', '-m', 'seed'); g(w1, 'push', '-q', 'origin', 'main');
  await vscode.workspace.getConfiguration('acadus').update('overleaf.remoteUrl', 'file://' + bare, vscode.ConfigurationTarget.Workspace);
  await new Promise((r) => setTimeout(r, 500));
  s.window.messages.length = 0; s.setAnswer('Allow');
  await t('acadus_overleaf_pull');
  await t('acadus_overleaf_show_conflict', { path: 'paper/main.tex' });
  await t('acadus_overleaf_show_conflict', { path: 'nope.tex' });
  s.setAnswer('Deny'); s.window.messages.length = 0;
  await t('acadus_overleaf_push', {}, 'deny');
  log('modals', modals().length, JSON.stringify(modals().map((m: any) => [m.message, m.detail])));
  s.setAnswer('Allow');
  await t('acadus_overleaf_push', {}, 'allow with conflicts');
  await t('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: '../evil.tex', action: 'custom', content: 'x' }] }, 'outside');
  await t('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: 'paper/main.tex', action: 'bogus' }] }, 'bad action');
  await t('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: 'paper/main.tex', action: 'custom' }] }, 'custom without content');
  await t('acadus_overleaf_show_conflict', { path: 'paper/main.tex' }, 'again');
  await t('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: 'paper/main.tex', action: 'custom', content: 'MERGED\n' }] }, 'custom');
  log('main.tex now', JSON.stringify(readFileSync(path.join(s.root, 'paper', 'main.tex'), 'utf8').slice(0, 40)));
  await t('acadus_overleaf_push', {}, 'allow after resolve');
  log('remote log', execFileSync('git', ['--git-dir', bare, 'log', '--oneline', '-3']).toString());
  log('remote main.tex', execFileSync('git', ['--git-dir', bare, 'show', 'main:paper/main.tex']).toString());
  await s.setBrave(true); s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_overleaf_push', {}, 'brave');
  log('modals brave', modals().length);
  await s.setBrave(undefined);
  // remote edits then pull (no conflict)
  g(w1, 'pull', '-q', 'origin', 'main'); writeFileSync(path.join(w1, 'paper', 'extra.tex'), 'extra changed\n'); g(w1, 'commit', '-q', '-am', 'edit'); g(w1, 'push', '-q', 'origin', 'main');
  await t('acadus_overleaf_pull', {}, 'remote edit');
  log('extra.tex', JSON.stringify(readFileSync(path.join(s.root, 'paper', 'extra.tex'), 'utf8')));
  // agents tools
  await t('acadus_agent_engines', { check: true, engine: 'fake' });
  await t('acadus_agent_engines', { check: true, engine: 'nope' });
  await t('acadus_agent_jobs', { role: 'rewrite' });
  await s.close();
}
