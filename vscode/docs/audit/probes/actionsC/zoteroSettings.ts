import * as vscode from 'vscode';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SecretKeys } from '@acadus/core';
import { boot, say, sleep, waitFor } from './common';

const item = (key: string, title: string, doi = '') => ({
  key,
  data: { title, itemType: 'journalArticle', date: '2020-01-01', DOI: doi, creators: [{ lastName: 'Smith', firstName: 'A', creatorType: 'author' }] },
  meta: { creatorSummary: 'Smith' },
});
const bibtex = (key: string, title: string) => `@article{${key}2020,\n  title = {${title}},\n  author = {Smith, A},\n  year = {2020}\n}\n`;

export async function run(): Promise<void> {
  const { shell, window } = await boot();
  const workspace = shell.workspaces.list()[0]!;
  const root = workspace.root;
  const settings = workspace.platform.settings;

  // ---- fake Zotero local API and fake AI endpoint on 127.0.0.1
  const requests: string[] = [];
  let aiStatus = 200;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push(`${req.method} ${req.url}`);
    const send = (body: string, type = 'application/json') => {
      res.writeHead(200, { 'content-type': type });
      res.end(body);
    };
    if (url.pathname === '/chat/completions') {
      res.writeHead(aiStatus);
      res.end('{}');
      return;
    }
    if (url.pathname === '/api/users/0/groups') return send('[]');
    if (/\/collections/.test(url.pathname) && !/items/.test(url.pathname)) {
      return send(JSON.stringify([{ key: 'COLL1', data: { name: 'Attention', parentCollection: false } }]));
    }
    if (/\/collections\/COLL1\/items\/top/.test(url.pathname)) {
      return send(JSON.stringify([item('AAAA1111', 'Attention is all you need', '10.1/abc'), item('BBBB2222', 'Adam optimizer'), item('CCCC3333', 'Dropout')]));
    }
    const bib = /\/items\/([A-Z0-9]+)$/.exec(url.pathname);
    if (bib && url.searchParams.get('format') === 'bibtex') {
      const titles: Record<string, string> = { AAAA1111: 'Attention is all you need', BBBB2222: 'Adam optimizer', CCCC3333: 'Dropout' };
      return send(bibtex(bib[1]!.slice(0, 4).toLowerCase(), titles[bib[1]!] ?? 'x'), 'text/plain');
    }
    if (url.pathname.endsWith('/items')) {
      return send(JSON.stringify([item('AAAA1111', 'Attention is all you need')]));
    }
    res.writeHead(404);
    res.end('no');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await settings.update('acadus.zotero.localApiBaseUrl', base, 'workspace');
  await settings.update('acadus.zotero.bibPath', 'probe.bib', 'workspace');
  window.answer = (request) => (request.modal ? 'Yes' : undefined);

  const lastText = () => window.texts().at(-1) ?? '';

  // ---- ACT-107 Zotero: Test connection
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.zotero.testConnection');
  say('ACT-107', /Connected to Zotero/.test(lastText()), `connected: ${JSON.stringify(window.messages.at(-1))}`);
  await settings.update('acadus.zotero.localApiBaseUrl', 'http://127.0.0.1:1', 'workspace');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.zotero.testConnection');
  say('ACT-107', window.messages.at(-1)?.severity === 'warning', `unreachable: ${JSON.stringify(window.messages.at(-1))}`);
  await settings.update('acadus.zotero.localApiBaseUrl', '', 'workspace');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.zotero.testConnection');
  say('ACT-107', 'info', `blank URL text: ${lastText()}`);
  await settings.update('acadus.zotero.localApiBaseUrl', base, 'workspace');

  // ---- ACT-70/71/74 through the real ports of the view
  const z = (key: string, title: string, doi = '') => ({ key, itemType: 'journalArticle', title, creatorSummary: 'Smith', date: '2020', doi, libraryId: '0', libraryName: 'My Library', libraryIsGroup: false });
  await waitFor(() => true, 10);
  let status: unknown;
  try {
    status = await vscode.commands.executeCommand('acadus.zotero.addToBibliography', [z('AAAA1111', 'Attention is all you need'), z('BBBB2222', 'Adam optimizer')]);
    say('ACT-70', status === '2 references added.', `status ${JSON.stringify(status)}`);
  } catch (e) {
    say('ACT-70', false, `threw ${String(e)}`);
  }
  const bibPath = path.join(root, 'paper', 'probe.bib');
  const bibText = await readFile(bibPath, 'utf8').catch(() => '<no file>');
  say('ACT-70', (bibText.match(/@article/g) ?? []).length === 2, `bib has ${(bibText.match(/@article/g) ?? []).length} entries`);
  const tracked = JSON.parse(await readFile(path.join(root, '.acadus', 'zotero-references.json'), 'utf8').catch(() => '[]'));
  say('ACT-70', 'info', `tracked sidecar entries: ${Array.isArray(tracked) ? tracked.length : JSON.stringify(tracked).slice(0, 80)}`);

  window.messages.length = 0;
  status = await vscode.commands.executeCommand('acadus.zotero.addAllInCollection', {
    items: [z('CCCC3333', 'Dropout')],
    collectionName: 'Attention',
    libraryName: 'My Library',
  });
  const confirm = window.messages.find((m) => m.modal);
  say('ACT-71', confirm?.message === 'Add 1 reference from “Attention” (My Library) to the bibliography?', `modal ${JSON.stringify(confirm?.message)}, buttons ${JSON.stringify(confirm?.buttons.map((b) => b.title))}, status ${JSON.stringify(status)}`);
  const bib3 = await readFile(bibPath, 'utf8');
  say('ACT-71', (bib3.match(/@article/g) ?? []).length === 3, `bib now ${(bib3.match(/@article/g) ?? []).length} entries`);

  // hand edit one tracked entry, then remove it
  const edited = bib3.replace('Adam optimizer', 'Adam optimizer EDITED BY HAND');
  await writeFile(bibPath, edited);
  await sleep(1500);
  window.messages.length = 0;
  status = await vscode.commands.executeCommand('acadus.zotero.removeFromBibliography', [{ citeKey: 'bbbb2020' }]);
  say('ACT-74', 'info', `remove edited entry: returned ${JSON.stringify(status)}; messages shown: ${JSON.stringify(window.messages.map((m) => [m.severity, m.message]))}`);
  const stillThere = (await readFile(bibPath, 'utf8')).includes('EDITED BY HAND');
  say('ACT-74', stillThere, `hand edited entry kept in file: ${stillThere}`);
  window.messages.length = 0;
  status = await vscode.commands.executeCommand('acadus.zotero.removeFromBibliography', [{ citeKey: 'cccc2020' }]);
  const afterRemove = await readFile(bibPath, 'utf8');
  say('ACT-74', !afterRemove.includes('Dropout'), `untouched entry removed; status ${JSON.stringify(status)}`);

  // ---- ACT-75 resolve conflicts opens the review editor
  const tabsOf = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('acadus.review'));
  const pending = vscode.commands.executeCommand('acadus.zotero.resolveConflicts');
  try {
    await waitFor(() => tabsOf().length === 1, 15_000);
    say('ACT-75', true, `review tab opened: "${tabsOf()[0]!.label}"`);
    await vscode.commands.executeCommand('acadus.review.discard');
  } catch (e) {
    say('ACT-75', false, `no review tab: ${String(e)}`);
  }
  await pending;

  // ---- ACT-110 AI rewrite test connection
  await settings.update('acadus.ai.http.baseUrl', base, 'user');
  await settings.update('acadus.ai.http.model', 'fake-model', 'user');
  window.messages.length = 0;
  await shell.platform.secrets.set(SecretKeys.aiApiKey, '');
  await vscode.commands.executeCommand('acadus.rewrite.testConnection');
  say('ACT-110', 'info', `no key: ${lastText()}`);
  await shell.platform.secrets.set(SecretKeys.aiApiKey, 'sk-fake');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.rewrite.testConnection');
  say('ACT-110', /OK: HTTP 200/.test(lastText()), `200: ${lastText()}`);
  aiStatus = 401;
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.rewrite.testConnection');
  say('ACT-110', /Error: HTTP 401/.test(lastText()), `401: ${lastText()} buttons ${JSON.stringify(window.messages.at(-1)?.buttons)}`);
  await shell.platform.secrets.set(SecretKeys.aiApiKey, '');

  // ---- ACT-109 Check engine (fake claude)
  const dir = path.join(os.tmpdir(), `acadus-auditC-claude-${process.pid}`);
  await mkdir(dir, { recursive: true });
  const fake = path.join(dir, 'claude');
  await writeFile(fake, '#!/bin/sh\necho "2.1.99 (Claude Code) [fake]"\nexit 0\n');
  await chmod(fake, 0o755);
  await settings.update('acadus.agents.claudeCli.executablePath', fake, 'workspace');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.agents.checkEngine', 'claude-cli');
  say('ACT-109', 'info', `fake claude: ${lastText()}`);
  await settings.update('acadus.agents.claudeCli.executablePath', '/nonexistent/claude', 'workspace');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.agents.checkEngine', 'claude-cli');
  say('ACT-109', 'info', `missing claude: ${lastText()} buttons ${JSON.stringify(window.messages.at(-1)?.buttons)}`);
  window.messages.length = 0;
  window.picks.length = 0;
  await vscode.commands.executeCommand('acadus.agents.checkEngine');
  say('ACT-109', window.picks.length === 1, `no id: quick pick offered ${JSON.stringify(window.picks[0]?.entries.map((e) => e.label))}`);

  // ---- ACT-111 LaTeX toolchain
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.latex.validateToolchain');
  say('ACT-111', 'info', `with latexmk: ${lastText()}`);
  say('ACT-111', 'info', `button list: ${JSON.stringify(window.messages.at(-1)?.buttons)}`);

  // ---- ACT-112 detect acadus-exp (real read-only tool 0.2.0)
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.detectAcadusExp');
  say('ACT-112', 'info', `detect: ${lastText()}`);

  // ---- ACT-87 useBuiltInRunner
  await settings.update('acadus.runner.kind', 'acadus-exp', 'workspace');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.useBuiltInRunner');
  say('ACT-87', settings.get('acadus.runner.kind') === 'built-in', `runner now ${settings.get('acadus.runner.kind')}; message ${lastText()}`);

  // ---- ACT-106 pull without URL
  await settings.update('acadus.overleaf.remoteUrl', '', 'workspace');
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.pullFromOverleaf');
  say('ACT-106', 'info', `no URL: ${lastText()} buttons ${JSON.stringify(window.messages.at(-1)?.buttons)}`);

  server.close();
  say('DONE', 'info', `requests: ${requests.length}`);
}
