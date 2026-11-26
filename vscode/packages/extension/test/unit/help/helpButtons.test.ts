import { beforeEach, describe, expect, it, vi } from 'vitest';

const opened: string[] = [];
vi.mock('vscode', () => ({
  env: { openExternal: (uri: string) => Promise.resolve(void opened.push(uri)) },
  Uri: { parse: (text: string) => text },
  window: {},
  commands: {},
}));

const { SHELL_HANDLERS } = await import('../../../src/commands/handlers/shellHandlers');
const { helpCommandOf, COMMAND_IDS } = await import('../../../src/contributes/commands');
const { MENUS, VIEW_IDS } = await import('../../../src/contributes/menus');
const { DOCS_BASE_URL } = await import('../../../src/help/docs');

const PAGES: Record<string, string> = {
  'acadus.overview': 'index.html',
  'acadus.provenance': 'concepts.html',
  'acadus.issues': 'troubleshooting.html',
  'acadus.runs': 'running.html',
  'acadus.experiments': 'experiments.html',
  'acadus.zotero': 'references.html',
};

describe('the help button in the title of each view (ACT-46)', () => {
  beforeEach(() => void (opened.length = 0));

  it('has its own command, declared, in the title of exactly its view', () => {
    for (const view of VIEW_IDS) {
      const command = helpCommandOf(view);
      expect(COMMAND_IDS.has(command), command).toBe(true);
      const entries = (MENUS['view/title'] ?? []).filter((item) => item.command === command);
      expect(entries.map((item) => item.when)).toEqual([`view == ${view}`]);
    }
  });

  it('opens the page of its own view, not the home page for all of them', async () => {
    for (const view of VIEW_IDS) {
      const handler = SHELL_HANDLERS[helpCommandOf(view)];
      expect(handler, view).toBeDefined();
      await handler?.({} as never);
    }
    expect(opened).toEqual(VIEW_IDS.map((view) => `${DOCS_BASE_URL}/${PAGES[view]}`));
    expect(new Set(opened).size).toBe(VIEW_IDS.length);
  });
});
