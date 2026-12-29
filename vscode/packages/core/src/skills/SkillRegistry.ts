/**
 * A curated skill offered through the Acadus Skill Registry. Each entry ships a folder under
 * `resources/skills/<id>/`, whose files that `resources/skills/files.json` lists are installed as they are into a
 * project's `.claude/skills/<id>/` so Claude Code
 * (or any other agent that reads `.claude/skills/`) picks it up. `sourceName`, `sourceUrl` and `license` give
 * the attribution of skills adapted from an outside guide; they are `null` for skills the Acadus team wrote.
 * All entries but `latex-advice` are copies of the skills of the Claude Code plugin, written by
 * `scripts/sync-registry-skills.py`.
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

export const FIGURE_OPTIONS_SKILL: AcadusSkill = {
  id: 'figure-options',
  displayName: 'Figure Options',
  summary:
    'Proposes two to four designs of a TikZ figure from your code or method, built from ' +
    'drawings of networks, data, code and results, and shows them side by side at printed ' +
    'size so you can choose one.',
  sourceName: null,
  sourceUrl: null,
  license: null,
};

export const TIKZ_DIAGRAMS_SKILL: AcadusSkill = {
  id: 'tikz-diagrams',
  displayName: 'TikZ Diagrams',
  summary:
    'Draws, changes and checks TikZ figures with the Acadus diagram tools, which the VS Code ' +
    'extension and the acadus command line have.',
  sourceName: null,
  sourceUrl: null,
  license: null,
};

export const SLIDES_SKILL: AcadusSkill = {
  id: 'slides',
  displayName: 'Slides',
  summary:
    'Makes and improves a talk as a Beamer deck with the values and figures of the paper, using the ' +
    'Acadus slide tools of the VS Code extension and the acadus command line.',
  sourceName: null,
  sourceUrl: null,
  license: null,
};

export const PLAIN_WRITING_SKILL: AcadusSkill = {
  id: 'plain-writing',
  displayName: 'Plain Writing',
  summary:
    'Reads a draft for the patterns that make text sound generic or written by a chatbot, and ' +
    'proposes clearer wording.',
  sourceName: 'Wikipedia, Signs of AI writing',
  sourceUrl: 'https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing',
  license: 'CC BY-SA 4.0',
};

export const STYLE_COUNTS_SKILL: AcadusSkill = {
  id: 'style-counts',
  displayName: 'Style Counts',
  summary:
    'Counts grammatical features and word choices in a .tex file and compares them with ' +
    'published measurements of human and model writing. Needs Python 3.',
  sourceName: null,
  sourceUrl: null,
  license: null,
};

export const CITATIONS_SKILL: AcadusSkill = {
  id: 'citations',
  displayName: 'Citation Check',
  summary:
    'Checks that the entries of a .bib file are real papers with the right title, authors, ' +
    'year and venue. Needs acadus-kb.',
  sourceName: null,
  sourceUrl: null,
  license: null,
};

/** Every skill the registry offers. */
export const ACADUS_SKILLS: readonly AcadusSkill[] = [
  LATEX_ADVICE_SKILL,
  FIGURE_OPTIONS_SKILL,
  TIKZ_DIAGRAMS_SKILL,
  SLIDES_SKILL,
  PLAIN_WRITING_SKILL,
  STYLE_COUNTS_SKILL,
  CITATIONS_SKILL,
];

export function skillFromId(id: string): AcadusSkill | undefined {
  return ACADUS_SKILLS.find((skill) => skill.id === id);
}
