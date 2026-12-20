import * as vscode from 'vscode';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { SkillRegistryServiceKey, ACADUS_SKILLS } from '@acadus/core';
import { boot, say, sleep } from './common';

export async function run(): Promise<void> {
  const { shell, window } = await boot();
  const workspace = shell.workspaces.list()[0]!;
  const settings = workspace.platform.settings;

  // ---- ACT-103 skill registry service in the real host (bundled resources)
  const registry = workspace.get(SkillRegistryServiceKey);
  const skill = ACADUS_SKILLS[0]!;
  const dir = path.join(workspace.root, '.claude', 'skills', skill.id);
  const before = await stat(dir).then(() => true, () => false);
  const installed = await registry.install(skill);
  const after = await stat(path.join(dir, 'SKILL.md')).then(() => true, () => false);
  say('ACT-103', installed && after, `skill ${skill.id}: installed before=${before}; install()=${installed}; SKILL.md exists=${after}; listed installed=${(await registry.listSkills()).find((s) => s.skill.id === skill.id)?.installed}`);
  const removed = await registry.uninstall(skill);
  const gone = await stat(dir).then(() => false, () => true);
  say('ACT-103', removed && gone, `uninstall()=${removed}; folder gone=${gone}; skills offered: ${ACADUS_SKILLS.map((s) => s.id).join(', ')}`);

  // ---- ACT-94 acadus-kb missing: dialog with Copy Install Command
  await settings.update('acadus.knowledgeBase.executablePath', '/nonexistent/acadus-kb', 'workspace');
  window.answer = (request) => (request.modal ? 'Copy Install Command' : undefined);
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.knowledgeBase.open');
  await sleep(1500);
  const modal = window.messages.find((m) => m.modal);
  say('ACT-94', modal !== undefined, `dialog: ${JSON.stringify(modal)}`);
  say('ACT-94', 'info', `clipboard: ${await vscode.env.clipboard.readText()}`);
  say('ACT-94', 'info', `follow-up notices: ${JSON.stringify(window.messages.filter((m) => !m.modal).map((m) => m.message))}`);
  say('DONE', 'info', 'skillsKb');
}
