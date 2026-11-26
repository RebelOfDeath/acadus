import path from 'node:path';
import type { FileSystem } from '../contracts';

/**
 * A bundled paper template. `manuscriptFiles` lists the files, relative to `templates/<id>/`, that are copied
 * as they are into the manuscript root. Each template folder also holds `claude-md-snippet.md` and `SKILL.md`
 * for the do's and don'ts snippet and the style skill, and the internal `guidelines.md` and `NOTICE.md`
 * (and for ACM `source/`) that are never copied into a project. Kotlin: `PaperTemplate`.
 */
export interface PaperTemplate {
  readonly id: string;
  readonly displayName: string;
  readonly manuscriptFiles: readonly string[];
}

export const PLAIN_TEMPLATE: PaperTemplate = {
  id: 'plain',
  displayName: 'Plain (no venue template)',
  manuscriptFiles: [],
};

/** The seven templates in the order of the Kotlin enum. The form lists them in this order. */
export const PAPER_TEMPLATES: readonly PaperTemplate[] = [
  PLAIN_TEMPLATE,
  {
    id: 'acm',
    displayName: 'ACM (acmart, sigconf)',
    manuscriptFiles: ['main.tex', 'acmart.cls', 'ACM-Reference-Format.bst', 'references.bib'],
  },
  {
    id: 'ieee',
    displayName: 'IEEE (IEEEtran, conference)',
    manuscriptFiles: ['main.tex', 'IEEEtran.cls', 'IEEEtran.bst', 'references.bib'],
  },
  {
    id: 'neurips',
    displayName: 'NeurIPS',
    manuscriptFiles: ['main.tex', 'neurips_2026.sty', 'checklist.tex', 'references.bib'],
  },
  {
    id: 'icml',
    displayName: 'ICML',
    manuscriptFiles: [
      'main.tex',
      'icml2026.sty',
      'icml2026.bst',
      'algorithm.sty',
      'algorithmic.sty',
      'fancyhdr.sty',
      'references.bib',
    ],
  },
  {
    id: 'iclr',
    displayName: 'ICLR (iclr2026_conference)',
    manuscriptFiles: [
      'main.tex',
      'iclr2026_conference.sty',
      'iclr2026_conference.bst',
      'fancyhdr.sty',
      'natbib.sty',
      'references.bib',
    ],
  },
  {
    id: 'aaai',
    displayName: 'AAAI (aaai2026)',
    manuscriptFiles: ['main.tex', 'aaai2026.sty', 'aaai2026.bst', 'references.bib'],
  },
];

/** The template with `id`, or Plain for an unknown id. Kotlin: `PaperTemplate.fromId`. */
export function paperTemplateFromId(id: string): PaperTemplate {
  return PAPER_TEMPLATES.find((t) => t.id === id) ?? PLAIN_TEMPLATE;
}

/** The template with exactly this id (no fallback), or `undefined`. */
export function findPaperTemplate(id: string): PaperTemplate | undefined {
  return PAPER_TEMPLATES.find((t) => t.id === id);
}

/**
 * The venue template whose class or style file (the second entry of `manuscriptFiles`) sits in
 * `manuscriptDir`, or `undefined`. The template a project was scaffolded with is a per-user setting, so a
 * fresh clone of a venue-template project would otherwise look like a plain one. Kotlin: `PaperTemplate.detect`.
 */
export async function detectPaperTemplate(
  fs: FileSystem,
  manuscriptDir: string,
): Promise<PaperTemplate | undefined> {
  for (const template of PAPER_TEMPLATES) {
    if (template === PLAIN_TEMPLATE) continue;
    const marker = template.manuscriptFiles[1];
    if (
      marker !== undefined &&
      (await fs.stat(path.join(manuscriptDir, marker)))?.type === 'file'
    ) {
      return template;
    }
  }
  return undefined;
}

/**
 * The files any template provides as venue infrastructure (class, style and `.bst` files, boilerplate such as
 * NeurIPS's `checklist.tex`): deterministic results of the template choice, safe to swap and apply without
 * review. `main.tex` and `references.bib` are left out although every template lists them, since they carry
 * the author's content. Other `.tex` files (a section included from `main.tex`) are content too.
 */
export const INFRASTRUCTURE_FILES: ReadonlySet<string> = new Set(
  PAPER_TEMPLATES.flatMap((t) => t.manuscriptFiles).filter(
    (f) => f !== 'main.tex' && f !== 'references.bib',
  ),
);
