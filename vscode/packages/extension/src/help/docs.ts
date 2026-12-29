/**
 * Help topics and the documentation pages they open (parity items XC-27, XC-28, XC-29). The pages are the
 * human guide at https://acadus.io/docs/, one `.html` page per slug.
 */
export const DOCS_BASE_URL = 'https://acadus.io/docs';

/** Topic id to page of the guide. */
export const HELP_TOPICS: Readonly<Record<string, string>> = {
  home: 'index.html',
  overview: 'concepts.html',
  concepts: 'concepts.html',
  installation: 'install.html',
  quickstart: 'quickstart.html',
  'declaring-artifacts': 'concepts.html',
  'external-runs': 'experiments.html',
  'manifest-reference': 'concepts.html',
  'binding-manuscript': 'manuscript.html',
  'latex-guide': 'manuscript.html',
  'ai-configuration': 'manuscript.html',
  citations: 'manuscript.html',
  'zotero-integration': 'manuscript.html',
  'settings-reference': 'settings.html',
  troubleshooting: 'troubleshooting.html',
  faq: 'troubleshooting.html',
  'overleaf-sync': 'overleaf.html',
  'knowledge-base': 'literature.html',
  agents: 'ai-agents.html',
  ideation: 'ideas.html',
  experiments: 'experiments.html',
  diagrams: 'diagrams.html',
  slides: 'slides.html',
  templates: 'quickstart.html',
  running: 'experiments.html',
  implementation: 'ideas.html',
  pycharm: 'install.html',
};

/** The documentation address for a topic. An unknown or missing topic opens the home page. */
export function urlFor(topic: string | undefined): string {
  const page =
    topic !== undefined && Object.hasOwn(HELP_TOPICS, topic) ? HELP_TOPICS[topic] : undefined;
  return `${DOCS_BASE_URL}/${page ?? HELP_TOPICS['home']}`;
}

/** The help topic of each view (parity item XC-28). */
export const VIEW_HELP_TOPICS: Readonly<Record<string, string>> = {
  'acadus.overview': 'home',
  'acadus.provenance': 'concepts',
  'acadus.issues': 'troubleshooting',
  'acadus.runs': 'running',
  'acadus.experiments': 'experiments',
  'acadus.zotero': 'zotero-integration',
  'acadus.trajectory': 'ideation',
  'acadus.knowledgeBase': 'knowledge-base',
};

/** The documentation address for a view id; an unknown view opens the home page. */
export function urlForView(viewId: string | undefined): string {
  return urlFor(viewId === undefined ? undefined : VIEW_HELP_TOPICS[viewId]);
}

/** Where to get the LaTeX distribution for a platform (parity item XC-67). */
export function latexInstallUrl(platform: NodeJS.Platform): string {
  switch (platform) {
    case 'darwin':
      return 'https://tug.org/mactex/';
    case 'win32':
      return 'https://miktex.org/download';
    default:
      return 'https://tug.org/texlive/';
  }
}

/** The texts of the About dialog (parity item XC-30), with the project repository. */
export const ABOUT = {
  summary:
    'Keeps a manuscript in sync with the code and data that produced it: provenance, staleness, regeneration, and reviewable prose rewrites.',
  notice:
    'An open-source project under the Apache-2.0 license, maintained by Roham Koohestani and contributors.',
  issuesUrl: 'https://github.com/RebelOfDeath/acadus/issues',
  repositoryUrl: 'https://github.com/RebelOfDeath/acadus',
} as const;

/** The three lines of the About message for a version. */
export function aboutText(version: string): { message: string; detail: string } {
  return {
    message: `Acadus ${version}`,
    detail: [
      ABOUT.summary,
      ABOUT.notice,
      `Documentation: ${DOCS_BASE_URL}`,
      `Issues and requests: ${ABOUT.issuesUrl}`,
      `Contributing: ${ABOUT.repositoryUrl}`,
    ].join('\n\n'),
  };
}
