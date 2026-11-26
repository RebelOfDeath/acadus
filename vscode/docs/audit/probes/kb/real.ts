// Probe: real acadus-kb 2.1.0 on a temp copy of iris-classification (its literature/ folder). No paid command runs.
import * as vscode from 'vscode';
import { execFileSync } from 'node:child_process';
import { KnowledgeBaseServiceKey } from '@acadus/core';
import { RecordingWindow } from '../../../../packages/extension/test/suite/util';

const out = (...a: unknown[]) => console.log('PROBE', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0];
  const kb = ws.get(KnowledgeBaseServiceKey);
  const window = new RecordingWindow();
  const restore = shell.platform.window.substitute(window);
  const st = await kb.status();
  out('status', JSON.stringify({ root: st.root, rel: st.relativePath, present: st.present, name: st.name, papers: st.papers, proposals: st.openProposals, location: st.location, agents: st.agentsConnected }));
  const tool = await kb.tool();
  out('tool', tool.executable, tool.version, 'problem=', tool.problem(false));
  const keys = shell.contextKeys;
  await new Promise((r) => setTimeout(r, 1500));
  out('keys', JSON.stringify({ present: keys.get('acadus.kbPresent'), server: keys.get('acadus.kbIsServer'), hosted: keys.get('acadus.kbHasHosted'), ups: keys.get('acadus.kbHasUpstreams') }));
  // Sync: plan is free; answer nothing (Cancel).
  window.answer = () => undefined;
  await vscode.commands.executeCommand('acadus.knowledgeBase.sync');
  out('sync texts', JSON.stringify(window.texts()), 'modal', JSON.stringify(window.messages.filter((m) => m.modal).map((m) => ({ m: m.message, d: m.detail, b: m.buttons.map((b) => b.title) }))));
  window.messages.length = 0;
  // Open tab through the real web server.
  await vscode.commands.executeCommand('acadus.knowledgeBase.open');
  const rt = (shell as any)[Symbol.for('acadus.kb.runtime')];
  const tab = rt.tabs.controllerFor(ws);
  for (let i = 0; i < 300 && tab.tabState.phase === 'starting'; i++) await sleep(250);
  out('tab phase', tab.tabState.phase, 'name', tab.tabState.name, 'title', vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label)).join('|'));
  if (tab.tabState.phase === 'ready') {
    const url = new URL(tab.tabState.src);
    const html = await (await fetch(`${url.origin}${url.pathname}`)).text();
    out('page', html.length, 'bridge injected:', html.includes('__acadus/bridge.js'));
    const bridge = await (await fetch(`${url.origin}${url.pathname}__acadus/bridge.js`)).text();
    out('bridge sets localStorage acadus-theme:', bridge.includes("localStorage.setItem('acadus-theme'"), 'dataset.theme:', bridge.includes('dataset.theme'));
    out('no proxy token ->', (await fetch(`${url.origin}/healthz`)).status);
    const ps = execFileSync('ps', ['-axo', 'pid,command']).toString().split('\n').filter((l) => l.includes('serve web') && l.includes('acadus'));
    out('serve web processes while open:', ps.length, ps.map((l) => l.replace(/--token=\S+/, '--token=<hidden>').slice(0, 200)).join(' || '));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(4000);
    const ps2 = execFileSync('ps', ['-axo', 'pid,command']).toString().split('\n').filter((l) => l.includes('serve web') && l.includes('acadus') && l.includes('kbaudit') === false && l.includes(ws.root));
    out('serve web processes for this kb after close:', ps2.length);
  }
  restore.dispose();
}
