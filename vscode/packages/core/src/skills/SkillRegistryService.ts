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

  /** Copy the bundled `SKILL.md` into the project, replacing a previous install. `false` when the bundled file is missing. */
  async install(skill: AcadusSkill): Promise<boolean> {
    let content: string;
    try {
      content = await this.workspace.platform.resources.readText(`skills/${skill.id}/SKILL.md`);
    } catch {
      return false;
    }
    await this.workspace.platform.fs.writeFile(this.skillFile(skill), content);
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
