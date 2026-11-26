import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { SkillRegistryServiceKey } from '@acadus/core';
import { getExtension, waitFor } from '../../../../packages/extension/test/suite/util';

/** The service behind Open Skill Registry (ACT-28): install and uninstall change .claude/skills/<id>/SKILL.md. */
export async function run(): Promise<void> {
  const ext = getExtension();
  await waitFor(() => ext.isActive, 30_000);
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0]!;
  const svc = ws.get(SkillRegistryServiceKey);
  const list = await svc.listSkills();
  const cand = list.find((s) => !s.installed)!;
  const dir = path.join(ws.root, '.claude', 'skills', cand.skill.id);
  const exists = () => stat(path.join(dir, 'SKILL.md')).then(() => true, () => false);
  console.log(`PROBE ACT-28 skills=${list.length} installedBefore=${list.filter((s) => s.installed).length} candidate=${cand.skill.id} existsBefore=${await exists()}`);
  console.log(`PROBE ACT-28 install=${await svc.install(cand.skill)} exists=${await exists()} listedInstalled=${(await svc.listSkills()).find((s) => s.skill.id === cand.skill.id)?.installed}`);
  console.log(`PROBE ACT-28 uninstall=${await svc.uninstall(cand.skill)} exists=${await exists()} dirLeft=${await readdir(path.join(ws.root, '.claude', 'skills')).then((n) => n.includes(cand.skill.id))}`);
}
