import { PAPER_TEMPLATES } from '@acadus/core';
import type { TemplateInfo } from '@acadus/webview-ui/forms';

/** A short description of each venue template for the forms. The text is new in the port. */
export const TEMPLATE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  plain:
    'A plain article with the Acadus package. Choose this when no venue template is needed yet.',
  acm: 'The ACM master template in the two-column sigconf format, for ACM conferences.',
  ieee: 'The IEEE conference class IEEEtran, in two columns.',
  neurips: 'The NeurIPS style file with the paper checklist.',
  icml: 'The ICML style and bibliography style, with the algorithm packages it needs.',
  iclr: 'The ICLR conference style with its bibliography style.',
  aaai: 'The AAAI author kit style and bibliography style.',
};

/**
 * The templates of the forms: ids, names and manuscript files come from C7's `PAPER_TEMPLATES`, so they cannot
 * drift from the scaffolder; the descriptions are ours. A template without a description gets an empty one.
 */
export const DEFAULT_TEMPLATES: readonly TemplateInfo[] = PAPER_TEMPLATES.map((template) => ({
  id: template.id,
  name: template.displayName,
  description: TEMPLATE_DESCRIPTIONS[template.id] ?? '',
  files: [...template.manuscriptFiles],
}));
