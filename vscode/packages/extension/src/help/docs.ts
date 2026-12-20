/**
 * Help topics and the documentation pages they open (parity items XC-27, XC-28, XC-29). The pages are the
 * files of `docs/user/` (and `README.md` as `index`), rendered one `.html` page each.
 *
 * The base address is one constant. `site/build.py` renders the pages and `.github/workflows/docs.yml` publishes them
 * to the `gh-pages` branch on pushes to `main` that touch the documentation (CONTRIBUTING.md, "Documentation").
 * GitHub Pages is not enabled for the repository yet, and a private repository's site has a generated
 * `*.pages.github.io` address. Until the first publish shows the real address, this is the address of a public
 * Pages site for the organization's repository, which answers 404.
 */
export const DOCS_BASE_URL = 'https://jetbrains-research.github.io/acadus-vscode';

/** Topic id (the part after `com.jetbrains.acadus.` in the plugin) to page. */
export const HELP_TOPICS: Readonly<Record<string, string>> = {
  home: 'index.html',
  overview: 'concepts.html',
  concepts: 'concepts.html',
  installation: 'getting-started.html',
  quickstart: 'getting-started.html',
  'declaring-artifacts': 'artifacts.html',
  'external-runs': 'artifacts.html',
  'manifest-reference': 'manifest.html',
  'binding-manuscript': 'manuscript.html',
  'latex-guide': 'manuscript.html',
  'ai-configuration': 'ai-rewrites.html',
  citations: 'references.html',
  'zotero-integration': 'references.html',
  'settings-reference': 'settings.html',
  troubleshooting: 'troubleshooting.html',
  faq: 'troubleshooting.html',
  'overleaf-sync': 'overleaf.html',
  'knowledge-base': 'knowledge-base.html',
  agents: 'agents.html',
  ideation: 'ideation.html',
  experiments: 'experiments.html',
  templates: 'templates.html',
  // Added in the port: both pages exist but no topic of the plugin maps to them (parity item XC-27).
  running: 'running.html',
  implementation: 'implementation.html',
  pycharm: 'coming-from-pycharm.html',
};

/** The documentation address for a topic. An unknown or missing topic opens the home page. */
export function urlFor(topic: string | undefined): string {
  const page =
    topic !== undefined && Object.hasOwn(HELP_TOPICS, topic) ? HELP_TOPICS[topic] : undefined;
  return `${DOCS_BASE_URL}/${page ?? HELP_TOPICS['home']}`;
}

/** The help topic of each view (parity item XC-28). The Runs view uses `running` where the plugin used `declaring-artifacts`. */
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

/** The texts of the About dialog (parity item XC-30), with the VS Code extension's own repository. */
export const ABOUT = {
  summary:
    'Keeps a manuscript in sync with the code and data that produced it: provenance, staleness, regeneration, and reviewable prose rewrites.',
  notice:
    'An internal JetBrains Research project, maintained on the side. It is not an officially supported product, and there is no dedicated support team behind it.',
  issuesUrl: 'https://github.com/JetBrains-Research/acadus-vscode/issues',
  repositoryUrl: 'https://github.com/JetBrains-Research/acadus-vscode',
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
