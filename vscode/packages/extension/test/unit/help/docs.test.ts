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
    };
    for (const [topic, page] of Object.entries(expected)) {
      expect(urlFor(topic), topic).toBe(`${DOCS_BASE_URL}/${page}`);
    }
  });

  it('adds the running and implementation pages that the plugin never linked', () => {
    expect(urlFor('running')).toBe(`${DOCS_BASE_URL}/running.html`);
    expect(urlFor('implementation')).toBe(`${DOCS_BASE_URL}/implementation.html`);
    expect(Object.keys(HELP_TOPICS)).toContain('running');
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
    expect(urlForView('acadus.runs')).toBe(`${DOCS_BASE_URL}/running.html`);
    expect(urlForView('acadus.experiments')).toBe(`${DOCS_BASE_URL}/experiments.html`);
    expect(urlForView('acadus.zotero')).toBe(`${DOCS_BASE_URL}/references.html`);
    expect(urlForView('acadus.trajectory')).toBe(`${DOCS_BASE_URL}/ideation.html`);
    expect(urlForView('acadus.knowledgeBase')).toBe(`${DOCS_BASE_URL}/knowledge-base.html`);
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
    expect(text.detail).toContain('not an officially supported product');
    expect(text.detail).toContain(`Documentation: ${DOCS_BASE_URL}`);
    expect(text.detail).toContain(
      'Issues and requests: https://github.com/JetBrains-Research/acadus-vscode/issues',
    );
    expect(text.detail).toContain(
      'Contributing: https://github.com/JetBrains-Research/acadus-vscode',
    );
  });

  it('has no dashes in the user-facing text', () => {
    expect(aboutText('1').detail).not.toMatch(/[–—]| -- /);
  });
});
