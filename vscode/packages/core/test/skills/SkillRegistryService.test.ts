import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACADUS_SKILLS,
  LATEX_ADVICE_SKILL,
  registerSkillServices,
  skillFromId,
  SkillRegistryServiceKey,
} from '../../src';
import { InMemoryResources, sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace } from '../helpers/c7Workspace';

const projects = useTempProjects();

async function setup(options: { resources?: boolean } = {}) {
  const project = await projects.create();
  const { workspace, platform } = createRealWorkspace(project.dir, {
    registrations: [registerSkillServices],
    resources: options.resources ?? true,
  });
  const service = workspace.get(SkillRegistryServiceKey);
  const skillFile = path.join(project.dir, '.claude/skills/latex-advice/SKILL.md');
  return { project, service, platform, skillFile, workspace };
}

describe('SkillRegistryService', () => {
  it('testSkillStartsUninstalled', async () => {
    const t = await setup();
    expect(await t.service.isInstalled(LATEX_ADVICE_SKILL)).toBe(false);
    expect((await t.service.listSkills()).every((s) => !s.installed)).toBe(true);
  });

  it('testInstallCopiesBundledSkillMdIntoClaudeSkillsDir', async () => {
    const t = await setup();
    expect(await t.service.install(LATEX_ADVICE_SKILL)).toBe(true);
    const text = await readFile(t.skillFile, 'utf8');
    expect(text).toContain('dspinellis/latex-advice'); // the installed skill carries its attribution
    expect(text).toBe(await sourceResources().readText('skills/latex-advice/SKILL.md'));
    expect(await t.service.isInstalled(LATEX_ADVICE_SKILL)).toBe(true);
    expect(
      (await t.service.listSkills()).find((s) => s.skill === LATEX_ADVICE_SKILL)?.installed,
    ).toBe(true);
  });

  it('does not install NOTICE.md into the project', async () => {
    const t = await setup();
    await t.service.install(LATEX_ADVICE_SKILL);
    await expect(
      stat(path.join(t.project.dir, '.claude/skills/latex-advice/NOTICE.md')),
    ).rejects.toThrow();
  });

  it('testUninstallRemovesTheSkillDirectory', async () => {
    const t = await setup();
    await t.service.install(LATEX_ADVICE_SKILL);
    expect(await t.service.uninstall(LATEX_ADVICE_SKILL)).toBe(true);
    await expect(stat(t.skillFile)).rejects.toThrow();
    await expect(stat(path.dirname(t.skillFile))).rejects.toThrow();
    expect(await t.service.isInstalled(LATEX_ADVICE_SKILL)).toBe(false);
  });

  it('testUninstallOfNeverInstalledSkillReturnsFalse', async () => {
    const t = await setup();
    expect(await t.service.uninstall(LATEX_ADVICE_SKILL)).toBe(false);
  });

  it('install overwrites, uninstall removes the whole folder, a second uninstall says nothing was there', async () => {
    const t = await setup();
    await mkdir(path.dirname(t.skillFile), { recursive: true });
    await writeFile(t.skillFile, 'edited by hand');
    await writeFile(path.join(path.dirname(t.skillFile), 'extra.md'), 'x');
    await t.service.install(LATEX_ADVICE_SKILL);
    expect(await readFile(t.skillFile, 'utf8')).not.toBe('edited by hand');
    expect(await t.service.uninstall(LATEX_ADVICE_SKILL)).toBe(true);
    await expect(stat(path.join(path.dirname(t.skillFile), 'extra.md'))).rejects.toThrow();
    expect(await t.service.uninstall(LATEX_ADVICE_SKILL)).toBe(false);
  });

  it('installed means the file exists: a folder without SKILL.md is not installed', async () => {
    const t = await setup();
    await mkdir(path.dirname(t.skillFile), { recursive: true });
    expect(await t.service.isInstalled(LATEX_ADVICE_SKILL)).toBe(false);
    await writeFile(t.skillFile, 'x');
    expect(await t.service.isInstalled(LATEX_ADVICE_SKILL)).toBe(true);
  });

  it('install returns false when the bundled file is missing, and writes nothing', async () => {
    const project = await projects.create();
    const { workspace } = createRealWorkspace(project.dir, {
      registrations: [registerSkillServices],
      platform: { resources: new InMemoryResources({}) },
    });
    expect(await workspace.get(SkillRegistryServiceKey).install(LATEX_ADVICE_SKILL)).toBe(false);
    await expect(stat(path.join(project.dir, '.claude'))).rejects.toThrow();
  });

  it('describes the registry entry', () => {
    expect(ACADUS_SKILLS.map((skill) => skill.id)).toEqual([
      'latex-advice',
      'figure-options',
      'tikz-diagrams',
      'slides',
      'plain-writing',
      'style-counts',
      'citations',
    ]);
    expect(LATEX_ADVICE_SKILL).toEqual({
      id: 'latex-advice',
      displayName: 'LaTeX Writing Advice',
      summary:
        'Checklist covering LaTeX source hygiene, build/CI, bibliography management, math/table/figure formatting, typography, and scientific writing style.',
      sourceName: 'Diomidis Spinellis -- latex-advice',
      sourceUrl: 'https://github.com/dspinellis/latex-advice',
      license: 'CC BY-SA 4.0',
    });
    expect(skillFromId('latex-advice')).toBe(LATEX_ADVICE_SKILL);
    expect(skillFromId('nope')).toBeUndefined();
  });

  it('installs and removes every skill with all its files, byte for byte', async () => {
    const t = await setup();
    const files = JSON.parse(await sourceResources().readText('skills/files.json')) as Record<
      string,
      string[]
    >;
    for (const skill of ACADUS_SKILLS) {
      const dir = path.join(t.project.dir, '.claude/skills', skill.id);
      expect(await t.service.install(skill), skill.id).toBe(true);
      expect(files[skill.id]).toContain('SKILL.md');
      for (const file of files[skill.id]!) {
        expect(await readFile(path.join(dir, file), 'utf8'), file).toBe(
          await sourceResources().readText(`skills/${skill.id}/${file}`),
        );
      }
    }
    expect(files['figure-options']).toContain('scripts/new-options.mjs');
    expect(files['style-counts']).toContain('scripts/style_counts.py');
    expect((await t.service.listSkills()).every((s) => s.installed)).toBe(true);
    for (const skill of ACADUS_SKILLS) expect(await t.service.uninstall(skill)).toBe(true);
    expect((await t.service.listSkills()).some((s) => s.installed)).toBe(false);
  });

  it('writes nothing when one of the files is missing', async () => {
    const project = await projects.create();
    const { workspace } = createRealWorkspace(project.dir, {
      registrations: [registerSkillServices],
      platform: {
        resources: new InMemoryResources({
          'skills/files.json': '{"latex-advice": ["SKILL.md", "scripts/gone.py"]}',
          'skills/latex-advice/SKILL.md': 'x',
        }),
      },
    });
    expect(await workspace.get(SkillRegistryServiceKey).install(LATEX_ADVICE_SKILL)).toBe(false);
    await expect(stat(path.join(project.dir, '.claude'))).rejects.toThrow();
  });

  it('works in a folder with spaces and non-ASCII characters', async () => {
    const project = await projects.create(undefined, { hostileName: true });
    const { workspace } = createRealWorkspace(project.dir, {
      registrations: [registerSkillServices],
      resources: true,
    });
    const service = workspace.get(SkillRegistryServiceKey);
    expect(await service.install(LATEX_ADVICE_SKILL)).toBe(true);
    expect(await service.isInstalled(LATEX_ADVICE_SKILL)).toBe(true);
  });
});
