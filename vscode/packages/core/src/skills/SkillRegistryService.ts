import path from 'node:path';
import { type AcadusWorkspace, serviceKey } from '../contracts';
import { ACADUS_SKILLS, type AcadusSkill } from './SkillRegistry';

/** One registry entry with its state in this project. Kotlin: `SkillRegistryService.SkillStatus`. */
export interface SkillStatus {
  skill: AcadusSkill;
  installed: boolean;
}

/**
 * Lists the bundled skills and tracks whether each is installed into this project's `.claude/skills/<id>/`,
 * so both agents and the user can rely on `.claude/skills/` as the single source of truth for "is this skill
 * active here", with no separate flag that could drift from the files. Kotlin: `SkillRegistryService`.
 */
export class SkillRegistryService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private skillFile(skill: AcadusSkill): string {
    return this.workspace.resolve('.claude', 'skills', skill.id, 'SKILL.md');
  }

  async listSkills(): Promise<SkillStatus[]> {
    const result: SkillStatus[] = [];
    for (const skill of ACADUS_SKILLS) {
      result.push({ skill, installed: await this.isInstalled(skill) });
    }
    return result;
  }

  /** Installed means `.claude/skills/<id>/SKILL.md` exists. */
  async isInstalled(skill: AcadusSkill): Promise<boolean> {
    return (await this.workspace.platform.fs.stat(this.skillFile(skill))) !== undefined;
  }

  /**
   * Copy the files of the skill into the project, replacing a previous install. `false`, with nothing written,
   * when a bundled file is missing.
   */
  async install(skill: AcadusSkill): Promise<boolean> {
    const { fs, resources } = this.workspace.platform;
    let files: [name: string, content: string][];
    try {
      const listed = JSON.parse(await resources.readText('skills/files.json')) as Partial<
        Record<string, string[]>
      >;
      files = await Promise.all(
        (listed[skill.id] ?? []).map(async (name): Promise<[string, string]> => [
          name,
          await resources.readText(`skills/${skill.id}/${name}`),
        ]),
      );
    } catch {
      return false;
    }
    if (files.length === 0) return false;
    // SKILL.md last: it is what marks the skill as installed.
    files.sort(([a], [b]) => Number(a === 'SKILL.md') - Number(b === 'SKILL.md'));
    const dir = path.dirname(this.skillFile(skill));
    for (const [name, content] of files) await fs.writeFile(path.join(dir, name), content);
    return true;
  }

  /** Delete the whole skill folder. `true` when it existed. */
  async uninstall(skill: AcadusSkill): Promise<boolean> {
    const dir = path.dirname(this.skillFile(skill));
    const { fs } = this.workspace.platform;
    const existed = (await fs.stat(dir)) !== undefined;
    await fs.remove(dir, { recursive: true, force: true });
    return existed;
  }
}

export const SkillRegistryServiceKey = serviceKey<SkillRegistryService>('acadus.skills.registry');
