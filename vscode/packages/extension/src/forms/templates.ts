import type { TemplateInfo } from '@acadus/webview-ui/src/forms/types';

/**
 * The paper templates, as the plugin's `PaperTemplate` enum lists them (names and manuscript files), with a
 * short description for the form. C7 owns the real list in `core/src/scaffold`; callers pass that list when it
 * exists. Until then the forms use this one. The description texts are new in the port.
 */
export const DEFAULT_TEMPLATES: readonly TemplateInfo[] = [
  {
    id: 'plain',
    name: 'Plain (no venue template)',
    description:
      'A plain article with the Acadus package. Choose this when no venue template is needed yet.',
    files: [],
  },
  {
    id: 'acm',
    name: 'ACM (acmart, sigconf)',
    description: 'The ACM master template in the two-column sigconf format, for ACM conferences.',
    files: ['main.tex', 'acmart.cls', 'ACM-Reference-Format.bst', 'references.bib'],
  },
  {
    id: 'ieee',
    name: 'IEEE (IEEEtran, conference)',
    description: 'The IEEE conference class IEEEtran, in two columns.',
    files: ['main.tex', 'IEEEtran.cls', 'IEEEtran.bst', 'references.bib'],
  },
  {
    id: 'neurips',
    name: 'NeurIPS',
    description: 'The NeurIPS style file with the paper checklist.',
    files: ['main.tex', 'neurips_2026.sty', 'checklist.tex', 'references.bib'],
  },
  {
    id: 'icml',
    name: 'ICML',
    description: 'The ICML style and bibliography style, with the algorithm packages it needs.',
    files: [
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
    name: 'ICLR (iclr2026_conference)',
    description: 'The ICLR conference style with its bibliography style.',
    files: [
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
    name: 'AAAI (aaai2026)',
    description: 'The AAAI author kit style and bibliography style.',
    files: ['main.tex', 'aaai2026.sty', 'aaai2026.bst', 'references.bib'],
  },
];
