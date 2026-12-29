import { describe, expect, it } from 'vitest';
import {
  aboutText,
  DOCS_BASE_URL,
  HELP_TOPICS,
  latexInstallUrl,
  urlFor,
  urlForView,
  VIEW_HELP_TOPICS,
} from '../../../src/help/docs';
import { VIEW_IDS } from '../../../src/contributes/menus';

describe('help topics (XC-27)', () => {
  it('maps every topic of the plugin to its page', () => {
    const expected: Record<string, string> = {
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
      templates: 'quickstart.html',
    };
    for (const [topic, page] of Object.entries(expected)) {
      expect(urlFor(topic), topic).toBe(`${DOCS_BASE_URL}/${page}`);
    }
  });

  it('opens the guide slugs for the running and implementation topics', () => {
    expect(urlFor('running')).toBe(`${DOCS_BASE_URL}/experiments.html`);
    expect(urlFor('implementation')).toBe(`${DOCS_BASE_URL}/ideas.html`);
    expect(Object.keys(HELP_TOPICS)).toContain('running');
  });

  it('only opens pages of the guide at acadus.io', () => {
    const slugs = new Set([
      'index',
      'install',
      'quickstart',
      'concepts',
      'diagrams',
      'slides',
      'manuscript',
      'experiments',
      'literature',
      'ideas',
      'ai-agents',
      'overleaf',
      'settings',
      'troubleshooting',
    ]);
    expect(DOCS_BASE_URL).toBe('https://acadus.io/docs');
    for (const page of Object.values(HELP_TOPICS)) {
      expect(slugs.has(page.replace(/\.html$/, '')), page).toBe(true);
    }
  });

  it('opens the home page for an unknown or missing topic', () => {
    expect(urlFor('nonsense')).toBe(`${DOCS_BASE_URL}/index.html`);
    expect(urlFor(undefined)).toBe(`${DOCS_BASE_URL}/index.html`);
    expect(urlFor('constructor')).toBe(`${DOCS_BASE_URL}/index.html`);
    expect(urlFor('__proto__')).toBe(`${DOCS_BASE_URL}/index.html`);
  });
});

describe('help per view (XC-28)', () => {
  it('opens the page of each view', () => {
    expect(urlForView('acadus.overview')).toBe(`${DOCS_BASE_URL}/index.html`);
    expect(urlForView('acadus.provenance')).toBe(`${DOCS_BASE_URL}/concepts.html`);
    expect(urlForView('acadus.issues')).toBe(`${DOCS_BASE_URL}/troubleshooting.html`);
    expect(urlForView('acadus.runs')).toBe(`${DOCS_BASE_URL}/experiments.html`);
    expect(urlForView('acadus.experiments')).toBe(`${DOCS_BASE_URL}/experiments.html`);
    expect(urlForView('acadus.zotero')).toBe(`${DOCS_BASE_URL}/manuscript.html`);
    expect(urlForView('acadus.trajectory')).toBe(`${DOCS_BASE_URL}/ideas.html`);
    expect(urlForView('acadus.knowledgeBase')).toBe(`${DOCS_BASE_URL}/literature.html`);
  });

  it('has a topic for every view of the container, and falls back to home for others', () => {
    for (const view of VIEW_IDS) expect(VIEW_HELP_TOPICS[view], view).toBeDefined();
    expect(urlForView('acadus.unknown')).toBe(`${DOCS_BASE_URL}/index.html`);
    expect(urlForView(undefined)).toBe(`${DOCS_BASE_URL}/index.html`);
  });
});

describe('latexInstallUrl', () => {
  it('names the distribution for each platform', () => {
    expect(latexInstallUrl('darwin')).toBe('https://tug.org/mactex/');
    expect(latexInstallUrl('win32')).toBe('https://miktex.org/download');
    expect(latexInstallUrl('linux')).toBe('https://tug.org/texlive/');
  });
});

describe('aboutText (XC-30)', () => {
  it('shows the version, the summary, the notice and the three links', () => {
    const text = aboutText('1.2.3');
    expect(text.message).toBe('Acadus 1.2.3');
    expect(text.detail).toContain(
      'provenance, staleness, regeneration, and reviewable prose rewrites',
    );
    expect(text.detail).toContain('Apache-2.0');
    expect(text.detail).toContain(`Documentation: ${DOCS_BASE_URL}`);
    expect(text.detail).toContain(
      'Issues and requests: https://github.com/RebelOfDeath/acadus/issues',
    );
    expect(text.detail).toContain('Contributing: https://github.com/RebelOfDeath/acadus');
  });

  it('has no dashes in the user-facing text', () => {
    expect(aboutText('1').detail).not.toMatch(/[\u2013\u2014]| -- /);
  });
});
