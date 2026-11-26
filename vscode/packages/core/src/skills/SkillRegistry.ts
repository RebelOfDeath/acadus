/**
 * A curated skill offered through the Acadus Skill Registry. Each entry ships a `SKILL.md` under
 * `resources/skills/<id>/`, installed as it is into a project's `.claude/skills/<id>/SKILL.md` so Claude Code
 * (or any other agent that reads `.claude/skills/`) picks it up. `sourceName`, `sourceUrl` and `license` give
 * the attribution of skills adapted from an outside guide; they are `null` for skills the Acadus team wrote.
 * Kotlin: `AcadusSkill` in `engine/SkillRegistry.kt`.
 */
export interface AcadusSkill {
  readonly id: string;
  readonly displayName: string;
  readonly summary: string;
  readonly sourceName: string | null;
  readonly sourceUrl: string | null;
  readonly license: string | null;
}

export const LATEX_ADVICE_SKILL: AcadusSkill = {
  id: 'latex-advice',
  displayName: 'LaTeX Writing Advice',
  summary:
    'Checklist covering LaTeX source hygiene, build/CI, bibliography management, ' +
    'math/table/figure formatting, typography, and scientific writing style.',
  sourceName: 'Diomidis Spinellis -- latex-advice',
  sourceUrl: 'https://github.com/dspinellis/latex-advice',
  license: 'CC BY-SA 4.0',
};

/** Every skill the registry offers. */
export const ACADUS_SKILLS: readonly AcadusSkill[] = [LATEX_ADVICE_SKILL];

export function skillFromId(id: string): AcadusSkill | undefined {
  return ACADUS_SKILLS.find((skill) => skill.id === id);
}
