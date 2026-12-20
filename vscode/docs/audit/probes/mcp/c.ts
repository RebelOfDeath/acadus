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
  const out = '/tmp/audit-mcp/c-out.txt';
  writeFileSync(out, '');
  async function t(name: string, args: Record<string, unknown> = {}, note = '') {
    const r = await s.call(name, args);
    const shape = r.json && !r.isError ? resultShapeProblems(name, r.json) : [];
    appendFileSync(out, `### ${name} ${JSON.stringify(args)} ${note}\nisError=${r.isError} proto=${r.protocolError ?? ''} shape=${JSON.stringify(shape)}\n${(r.text || '').slice(0, 2500)}\n\n`);
    log(name, JSON.stringify(args).slice(0, 100), note, r.isError ? 'ERR' : 'ok', shape.length ? 'SHAPE ' + JSON.stringify(shape) : '', r.isError ? r.text.slice(0, 220) : '');
    return r;
  }
  const modals = () => s.window.messages.filter((m: any) => m.modal);
  const main = path.join(s.root, 'paper', 'main.tex');
  // ---- settings
  await t('acadus_get_settings');
  await t('acadus_update_setting', { key: 'latexEngine', value: 'xelatex' });
  await t('acadus_update_setting', { key: 'nope', value: 'x' });
  await t('acadus_update_setting', { key: 'latexEngine', value: 'bogus' });
  s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_update_setting', { key: 'claudeCliExecutablePath', value: '/tmp/x' }, 'deny (chooses executable)');
  log('modals', modals().length, JSON.stringify(modals().map((m: any) => [m.message, m.detail])));
  s.setAnswer('Allow');
  await t('acadus_update_setting', { key: 'claudeCliExecutablePath', value: '/nonexistent/claude' }, 'allow');
  s.window.messages.length = 0;
  await t('acadus_update_setting', { key: 'latexEngine', value: 'latexmk' }, 'no confirm expected');
  log('modals for non executable', modals().length);
  await s.setBrave(true); s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_update_setting', { key: 'codexExecutablePath', value: '/nonexistent/codex' }, 'brave');
  log('modals brave', modals().length);
  await s.setBrave(undefined);
  await t('acadus_set_secret', { name: 'bogus', value: 'hunter2' });
  await t('acadus_set_secret', { name: 'aiApiKey', value: 'hunter2' });
  const got = await s.call('acadus_get_settings'); log('secret leaked in get_settings', got.text.includes('hunter2'));
  await t('acadus_check_environment', { includeClaudeCli: false, includeZotero: false });
  await t('acadus_check_environment', { includeClaudeCli: false, includeZotero: true });
  // ---- manifest
  await t('acadus_declare_artifact', { script: 'scripts/train.py', artifactId: 'extra_val', kind: 'value', path: 'results/metrics.json', selector: '$.accuracy', producerId: 'train' });
  await t('acadus_declare_artifact', { script: 'scripts/train.py', artifactId: 'extra_val', kind: 'value', path: 'results/metrics.json', selector: '$.accuracy' }, 'duplicate');
  await t('acadus_declare_artifact', { script: 'scripts/train.py', artifactId: 'x2', kind: 'bogus', path: 'results/metrics.json' }, 'bad kind');
  await t('acadus_register_producer', { script: 'scripts/new.py', producerId: 'newp', artifacts: [{ id: 'newa', kind: 'value', path: 'results/new.json', selector: '$.v' }], inputs: ['data/iris.csv'] }, 'script missing');
  writeFileSync(path.join(s.root, 'scripts', 'new.py'), "import json\njson.dump({'v':1}, open('results/new.json','w'))\n");
  await t('acadus_register_producer', { script: 'scripts/new.py', producerId: 'newp', artifacts: [{ id: 'newa', kind: 'value', path: 'results/new.json', selector: '$.v' }], inputs: ['data/iris.csv'] });
  await t('acadus_register_producer', { script: 'scripts/new.py', producerId: 'newp' }, 'again');
  await t('acadus_list_producers');
  // ---- manuscript
  const before = readFileSync(main, 'utf8');
  const lines = before.split('\n');
  const idx = lines.findIndex((l) => l.includes('\\includegraphics'));
  log('includegraphics line', idx + 1);
  await t('acadus_bind_figure', { texFile: 'paper/main.tex', line: idx + 1, artifactId: 'fig_loss' }, 'already bound?');
  await t('acadus_bind_figure', { texFile: 'paper/main.tex', line: 1, artifactId: 'fig_loss' }, 'not an include');
  await t('acadus_bind_figure', { texFile: 'paper/main.tex', line: idx + 1, artifactId: 'nope' }, 'unknown id');
  await t('acadus_bind_figure', { texFile: '../x.tex', line: 1, artifactId: 'fig_loss' }, 'outside');
  await t('acadus_compile_manuscript');
  // ---- project setup
  await t('acadus_list_templates');
  await t('acadus_initialize_project', { dryRun: true });
  await t('acadus_list_skills');
  await t('acadus_install_skill', { skillId: 'latex-advice' });
  log('skill dir exists', existsSync(path.join(s.root, '.claude', 'skills', 'latex-advice')));
  await t('acadus_install_skill', { skillId: 'latex-advice', install: false });
  log('skill dir exists after uninstall', existsSync(path.join(s.root, '.claude', 'skills', 'latex-advice')));
  await t('acadus_install_skill', { skillId: 'nope' });
  // template migration
  engine.behavior = (job: any, handle: any) => handle.complete({ status: 'succeeded', text: 'FAKE MIGRATION' });
  s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_prepare_template_migration', { toTemplate: 'acm' }, 'deny');
  log('modals', modals().length, JSON.stringify(modals().map((m: any) => [m.message, m.detail])));
  s.setAnswer('Allow');
  await t('acadus_prepare_template_migration', { toTemplate: 'nope' }, 'unknown template');
  await t('acadus_prepare_template_migration', { toTemplate: 'acm' }, 'allow');
  await t('acadus_prepare_template_migration', { toTemplate: 'ieee' }, 'second pending');
  await t('acadus_apply_template_migration', { acceptPaths: ['nonexistent'] });
  await t('acadus_discard_template_migration');
  await t('acadus_apply_template_migration', {}, 'after discard');
  await t('acadus_discard_template_migration', {}, 'nothing pending');
  // bib
  await t('acadus_bib_status');
  await t('acadus_zotero_list_libraries');
  await t('acadus_zotero_search', { query: 'adam' });
  await t('acadus_zotero_list_collections');
  await t('acadus_zotero_collection_items', { collectionKey: 'ABC' });
  await t('acadus_bib_add_references', { itemKeys: ['ABCD'] });
  await t('acadus_bib_remove_reference', { citeKey: 'nope' });
  await t('acadus_bib_remove_reference', { citeKey: 'fisher_use_1936' }, 'cited? expect refusal');
  await t('acadus_bib_remove_reference', { citeKey: 'fisher_use_1936', force: true }, 'force');
  await t('acadus_bib_status');
  await t('acadus_bib_resolve_conflicts', { resolutions: [{ citeKey: 'zzz', action: 'remove' }] });
  await t('acadus_check_citations');
  // overleaf
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'ovl-'));
  const bare = path.join(scratch, 'remote.git');
  const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e.test', ...a], { cwd, stdio: 'ignore' });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const w1 = path.join(scratch, 'w1'); execFileSync('git', ['clone', '-q', bare, w1], { stdio: 'ignore' });
  g(w1, 'checkout', '-q', '-B', 'main');
  writeFileSync(path.join(w1, 'main.tex'), 'REMOTE MAIN\n'); writeFileSync(path.join(w1, 'extra.tex'), 'extra\n');
  g(w1, 'add', '-A'); g(w1, 'commit', '-q', '-m', 'seed'); g(w1, 'push', '-q', 'origin', 'main');
  await t('acadus_overleaf_pull', {}, 'not connected');
  await t('acadus_overleaf_connect', { remoteUrl: 'file://' + bare });
  s.window.messages.length = 0; s.setAnswer('Allow');
  await t('acadus_overleaf_pull');
  await t('acadus_overleaf_show_conflict', { path: 'main.tex' });
  await t('acadus_overleaf_show_conflict', { path: 'nope.tex' });
  s.setAnswer('Deny'); s.window.messages.length = 0;
  await t('acadus_overleaf_push', {}, 'deny');
  log('modals', modals().length, JSON.stringify(modals().map((m: any) => [m.message, m.detail])));
  s.setAnswer('Allow');
  await t('acadus_overleaf_push', {}, 'allow with conflicts');
  await t('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: 'main.tex', action: 'custom', content: 'MERGED\n' }] }, 'custom');
  await t('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: '../evil.tex', action: 'keep_local' }] }, 'outside');
  await t('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: 'main.tex', action: 'bogus' }] }, 'bad action');
  await t('acadus_overleaf_push', {}, 'allow after resolve');
  log('remote head', execFileSync('git', ['--git-dir', bare, 'log', '--oneline', '-3']).toString());
  await s.setBrave(true); s.window.messages.length = 0; s.setAnswer('Deny');
  await t('acadus_overleaf_push', {}, 'brave');
  log('modals brave', modals().length);
  await s.setBrave(undefined);
  await s.close();
}
