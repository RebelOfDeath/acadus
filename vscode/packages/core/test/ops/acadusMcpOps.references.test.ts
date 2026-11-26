import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ArsAdapter,
  ArsAdapterKey,
  BibSyncService,
  BibSyncServiceKey,
  TOOL_SPECS,
  ToolError,
  Toolbox,
  ZoteroAdapter,
  ZoteroAdapterKey,
  createWorkspaceResolver,
  registerOpsServices,
  type ZoteroHttp,
} from '../../src';
import { ReferencesOps } from '../../src/ops/ReferencesOps';
import { referencesTools } from '../../src/ops/tools/references';
import { createAgentTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { FileDocuments, NodeFileSystem } from '../../src/node';
import { expectResultShape } from './resultShape';

const projects = useTempProjects();

const SMITH_KEY = 'ABCD1234';
const SMITH_BIB = '@article{smith2020study,\n  title = {A Study of Things}\n}';
const handEdited = '@article{smith2020study,\n  title = {Hand-edited title}\n}';

function item(key: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    key,
    meta: { creatorSummary: 'Smith et al.' },
    data: { itemType: 'journalArticle', title, date: '2020', DOI: '10.1/x', ...extra },
  };
}

/** A Zotero local API that answers from a few canned bodies. */
function zoteroHttp(requests: string[] = []): ZoteroHttp {
  return async (url) => {
    requests.push(url);
    if (url.includes('format=bibtex')) {
      if (url.includes(`/items/${SMITH_KEY}?`)) return { statusCode: 200, body: SMITH_BIB };
      return { statusCode: 404, body: '' };
    }
    if (url.includes('/users/0/groups')) {
      return { statusCode: 200, body: JSON.stringify([{ id: 42, data: { name: 'Lab' } }]) };
    }
    if (url.includes('qmode=titleCreatorYear')) {
      if (url.includes('q=boom')) return { statusCode: 500, body: '' };
      const found = url.includes('groups/42')
        ? [item('GRP1', 'Group paper')]
        : [item(SMITH_KEY, 'A Study of Things'), item('EFGH5678', 'Another Study')];
      return { statusCode: 200, body: JSON.stringify(found) };
    }
    if (url.includes('/collections/COLL/items/top')) {
      return { statusCode: 200, body: JSON.stringify([item('CI1', 'In collection')]) };
    }
    if (url.includes('/collections/BAD/items/top')) return { statusCode: 404, body: '' };
    if (url.includes('/collections/COLL/collections')) return { statusCode: 200, body: '[]' };
    if (url.includes('/collections?')) {
      return {
        statusCode: 200,
        body: JSON.stringify([{ key: 'COLL', data: { name: 'Reading list' } }]),
      };
    }
    return { statusCode: 404, body: '' };
  };
}

async function setup(options: { requests?: string[]; manuscript?: string } = {}) {
  const project = await projects.create();
  const fs = new NodeFileSystem();
  const env = createAgentTestWorkspace({
    root: project.dir,
    defaultEngine: null,
    platform: { fs, documents: new FileDocuments(fs) },
    registrations: [
      registerOpsServices,
      (registry) => {
        registry.register(
          ZoteroAdapterKey,
          (ws) => new ZoteroAdapter(ws, zoteroHttp(options.requests)),
        );
        registry.register(BibSyncServiceKey, (ws) => new BibSyncService(ws));
        registry.register(ArsAdapterKey, (ws) => new ArsAdapter(ws));
      },
    ],
  });
  await env.platform.settings.update(
    'acadus.zotero.localApiBaseUrl',
    'http://127.0.0.1:1',
    'workspace',
  );
  await env.platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
  await mkdir(path.join(project.dir, 'paper'), { recursive: true });
  await writeFile(
    path.join(project.dir, 'paper/main.tex'),
    options.manuscript ??
      '\\documentclass{article}\n\\begin{document}\nHi\\cite{smith2020study}\n\\bibliography{references}\n\\end{document}\n',
  );
  const ops = new ReferencesOps(env.workspace);
  const bib = path.join(project.dir, 'paper/references.bib');
  return { project, ...env, ops, bib };
}

async function toolFailure(run: () => unknown): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a tool error');
}

describe('AcadusMcpOpsTest (references): Zotero', () => {
  it('lists the personal library first and the groups the account belongs to', async () => {
    const t = await setup();
    const libraries = await t.ops.libraries();
    expect(libraries.libraries).toEqual([
      { id: '0', name: 'My Library', isGroup: false },
      { id: '42', name: 'Lab', isGroup: true },
    ]);
    expectResultShape('acadus_zotero_list_libraries', libraries);
  });

  it('searches the personal library by default and a group by id, with the deep link', async () => {
    const requests: string[] = [];
    const t = await setup({ requests });
    const personal = await t.ops.search('study', '0', 25);
    expect(personal.items.map((i) => i.key)).toEqual([SMITH_KEY, 'EFGH5678']);
    expect(personal.items[0]).toEqual({
      key: SMITH_KEY,
      itemType: 'journalArticle',
      title: 'A Study of Things',
      creators: 'Smith et al.',
      date: '2020',
      doi: '10.1/x',
      libraryId: '0',
      link: `zotero://select/library/items/${SMITH_KEY}`,
    });
    expect(personal.truncated).toBe(false);
    expectResultShape('acadus_zotero_search', personal);
    const group = await t.ops.search('study', '42', 25);
    expect(group.items[0]).toMatchObject({
      key: 'GRP1',
      libraryId: '42',
      link: 'zotero://select/groups/42/items/GRP1',
    });
    expect(requests.at(-1)).toContain('/api/groups/42/items?q=study');
  });

  it('clamps the limit to 1 to 100 and treats a blank library id as the personal library', async () => {
    const requests: string[] = [];
    const t = await setup({ requests });
    await t.ops.search('x', '', 500);
    await t.ops.search('x', '0', 0);
    await t.ops.search('x', '0', -3);
    expect(
      requests.filter((u) => u.includes('qmode')).map((u) => /limit=(\d+)/.exec(u)?.[1]),
    ).toEqual(['100', '1', '1']);
    expect(requests.filter((u) => u.includes('qmode'))[0]).toContain('/api/users/0/items');
  });

  it('encodes unicode and spaces in the query', async () => {
    const requests: string[] = [];
    const t = await setup({ requests });
    await t.ops.search('Müller & Söhne 日本', '0', 5);
    expect(requests.at(-1)).toContain('q=M%C3%BCller+%26+S%C3%B6hne+%E6%97%A5%E6%9C%AC');
  });

  it('turns a failed search into the Kotlin error text', async () => {
    const t = await setup();
    expect((await toolFailure(() => t.ops.search('boom', '0', 5))).message).toBe(
      'Zotero search failed: Zotero responded with HTTP 500.',
    );
  });

  it('lists collections and their items, and reports a failed collection by key', async () => {
    const t = await setup();
    const collections = await t.ops.collections('0');
    expect(collections).toEqual({
      libraryId: '0',
      collections: [{ key: 'COLL', name: 'Reading list', parentKey: null }],
    });
    expectResultShape('acadus_zotero_list_collections', collections);
    const items = await t.ops.collectionItems('0', 'COLL');
    expect(items.items.map((i) => i.key)).toEqual(['CI1']);
    expectResultShape('acadus_zotero_collection_items', items);
    expect((await toolFailure(() => t.ops.collectionItems('0', 'BAD'))).message).toBe(
      "Could not list collection 'BAD': Zotero responded with HTTP 404.",
    );
  });

  it('an unknown group id is named Group <id> instead of failing', async () => {
    const t = await setup();
    expect((await t.ops.collections('777')).libraryId).toBe('777');
  });

  it('says Zotero is not configured when the base URL is blank', async () => {
    const t = await setup();
    await t.platform.settings.update('acadus.zotero.localApiBaseUrl', '', 'workspace');
    expect((await toolFailure(() => t.ops.search('x', '0', 5))).message).toBe(
      'Zotero search failed: Zotero is not configured.',
    );
    expect((await t.ops.libraries()).libraries).toHaveLength(1);
  });
});

describe('AcadusMcpOpsTest (references): the tracked .bib file', () => {
  it('adds a reference, tracks it and reports whether the manuscript declares the .bib', async () => {
    const t = await setup();
    const added = await t.ops.addReferences([SMITH_KEY], '0');
    expect(added.outcomes).toHaveLength(1);
    expect(added.outcomes[0]).toMatchObject({
      subject: SMITH_KEY,
      success: true,
      needsConflictResolution: false,
    });
    expect(added.bibliographyDeclared).toBe(true);
    expect(await readFile(t.bib, 'utf8')).toContain('smith2020study');
    expectResultShape('acadus_bib_add_references', added);
    const status = await t.ops.bibliography();
    expect(status).toEqual({
      bibliographyFiles: ['paper/references.bib'],
      bibliographyDeclared: true,
      tracked: [{ citeKey: 'smith2020study', zoteroKey: SMITH_KEY, library: 'My Library' }],
      conflicts: [],
    });
    expectResultShape('acadus_bib_status', status);
  });

  it('refuses an empty key list, and reports an unknown item as a failed outcome', async () => {
    const t = await setup();
    expect((await toolFailure(() => t.ops.addReferences([], '0'))).message).toBe(
      'Pass at least one Zotero item key.',
    );
    const result = await t.ops.addReferences(['NOPE0000'], '0');
    expect(result.outcomes[0]?.success).toBe(false);
    expect(result.outcomes[0]?.subject).toBe('NOPE0000');
  });

  it('adding the same item twice says it is already tracked and keeps one entry', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');
    const again = await t.ops.addReferences([SMITH_KEY], '0');
    expect(again.outcomes[0]).toMatchObject({
      success: true,
      message: `${SMITH_KEY} is already tracked.`,
    });
    expect((await readFile(t.bib, 'utf8')).match(/smith2020study/g)).toHaveLength(1);
  });

  it('says the manuscript does not declare the .bib when it never references it', async () => {
    const t = await setup({
      manuscript: '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n',
    });
    const added = await t.ops.addReferences([SMITH_KEY], '0');
    expect(added.bibliographyDeclared).toBe(false);
  });

  it('an entry edited outside shows as modified_externally; remove refuses without force and removes with it', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');
    await writeFile(t.bib, `${handEdited}\n`);
    const status = await t.ops.bibliography();
    expect(status.conflicts).toEqual([
      {
        citeKey: 'smith2020study',
        kind: 'modified_externally',
        trackedText: SMITH_BIB,
        currentText: handEdited,
      },
    ]);
    const refused = await t.ops.removeReference('smith2020study', false);
    expect(refused.outcomes[0]).toMatchObject({
      subject: 'smith2020study',
      success: false,
      needsConflictResolution: true,
    });
    expectResultShape('acadus_bib_remove_reference', refused);
    expect(await readFile(t.bib, 'utf8')).toContain('Hand-edited');
    const forced = await t.ops.removeReference('smith2020study', true);
    expect(forced.outcomes[0]?.success).toBe(true);
    expect(await readFile(t.bib, 'utf8')).not.toContain('smith2020study');
    expect((await t.ops.bibliography()).tracked).toEqual([]);
  });

  it('an entry deleted outside shows as deleted_externally with no current text', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');
    await writeFile(t.bib, '');
    const status = await t.ops.bibliography();
    expect(status.conflicts).toEqual([
      {
        citeKey: 'smith2020study',
        kind: 'deleted_externally',
        trackedText: SMITH_BIB,
        currentText: null,
      },
    ]);
  });

  it('resolves conflicts with keep_current, restore_tracked, remove and custom', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');

    await writeFile(t.bib, `${handEdited}\n`);
    let report = await t.ops.resolveConflicts([
      { citeKey: 'smith2020study', action: 'restore_tracked' },
    ]);
    expect(report.conflicts).toEqual([]);
    expect(await readFile(t.bib, 'utf8')).toContain('A Study of Things');
    expectResultShape('acadus_bib_resolve_conflicts', report);

    await writeFile(t.bib, `${handEdited}\n`);
    report = await t.ops.resolveConflicts([{ citeKey: 'smith2020study', action: 'KEEP_CURRENT' }]);
    expect(report.conflicts).toEqual([]);
    expect(await readFile(t.bib, 'utf8')).toContain('Hand-edited');

    await writeFile(t.bib, `${SMITH_BIB.replace('A Study', 'A Second Study')}\n`);
    const custom = '@article{smith2020study,\n  title = {Merged}\n}';
    report = await t.ops.resolveConflicts([
      { citeKey: 'smith2020study', action: 'custom', content: custom },
    ]);
    expect(report.conflicts).toEqual([]);
    expect(await readFile(t.bib, 'utf8')).toContain('Merged');

    await writeFile(t.bib, `${handEdited}\n`);
    report = await t.ops.resolveConflicts([{ citeKey: 'smith2020study', action: 'remove' }]);
    expect(report.tracked).toEqual([]);
    expect(await readFile(t.bib, 'utf8')).not.toContain('smith2020study');
  });

  it('refuses a key with no conflict, an unknown action and a custom resolution without content, writing nothing', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');
    await writeFile(t.bib, `${handEdited}\n`);
    expect(
      (await toolFailure(() => t.ops.resolveConflicts([{ citeKey: 'other', action: 'remove' }])))
        .message,
    ).toBe("'other' has no conflict; acadus_bib_status lists the current ones.");
    expect(
      (
        await toolFailure(() =>
          t.ops.resolveConflicts([{ citeKey: 'smith2020study', action: 'merge' }]),
        )
      ).message,
    ).toBe("Unknown action 'merge'. Use keep_current, restore_tracked, remove or custom.");
    expect(
      (
        await toolFailure(() =>
          t.ops.resolveConflicts([{ citeKey: 'smith2020study', action: 'custom' }]),
        )
      ).message,
    ).toBe("Resolution 'custom' for 'smith2020study' needs content.");
    expect(await readFile(t.bib, 'utf8')).toBe(`${handEdited}\n`);
    expect((await t.ops.bibliography()).conflicts).toHaveLength(1);
  });

  it('keeps a .bib with CRLF line endings and non-ASCII entries intact through a custom resolution', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');
    await writeFile(t.bib, `${handEdited}\n`);
    const custom = '@article{smith2020study,\r\n  title = {Überblick 😀}\r\n}';
    await t.ops.resolveConflicts([
      { citeKey: 'smith2020study', action: 'custom', content: custom },
    ]);
    expect(await readFile(t.bib, 'utf8')).toContain(custom);
  });
});

describe('AcadusMcpOpsTest (references): the citation check', () => {
  it('refuses when the check is not configured, with the Kotlin text', async () => {
    const t = await setup();
    await t.platform.settings.update('acadus.citations.mode', 'off', 'user');
    expect((await toolFailure(() => t.ops.checkCitations())).message).toBe(
      'The citation check is not configured: set arsMode (and its path) with acadus_update_setting.',
    );
  });

  it('reports a check that could not run as completed false with the reason', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');
    const report = await t.ops.checkCitations();
    expect(report.completed).toBe(false);
    expect(report.summary).toContain('The citation check did not complete.');
    expectResultShape('acadus_check_citations', report);
  });

  it('reports unresolved citations with reasons, or the keys alone when the report has no details', async () => {
    const t = await setup();
    await t.ops.addReferences([SMITH_KEY], '0');
    const ars = t.workspace.get(ArsAdapterKey);
    const original = ars.checkProjectCitations.bind(ars);
    ars.checkProjectCitations = async () => ({
      checked: 3,
      unresolved: ['a', 'b'],
      unresolvedDetails: [{ key: 'a', reason: 'no DOI' }],
      warnings: ['w1'],
      raw: '',
    });
    let report = await t.ops.checkCitations();
    expect(report).toMatchObject({
      completed: true,
      checked: 3,
      unresolved: [{ key: 'a', reason: 'no DOI' }],
      warnings: ['w1'],
    });
    expect(report.summary).toContain('Checked 3 citations.');
    ars.checkProjectCitations = async () => ({
      checked: 2,
      unresolved: ['x', 'y'],
      unresolvedDetails: [],
      warnings: [],
      raw: '',
    });
    report = await t.ops.checkCitations();
    expect(report.unresolved).toEqual([
      { key: 'x', reason: '' },
      { key: 'y', reason: '' },
    ]);
    ars.checkProjectCitations = original;
  });
});

describe('Toolbox: references tools', () => {
  async function boxed() {
    const t = await setup();
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: referencesTools,
      resolver: createWorkspaceResolver(
        () => [t.workspace],
        () => undefined,
      ),
      braveMode: () => false,
    });
    return { ...t, toolbox };
  }

  it('applies the Kotlin defaults (library 0, limit 25) and never asks', async () => {
    const t = await boxed();
    const outcome = await t.toolbox.call('acadus_zotero_search', { query: 'study' });
    expect(outcome.isError).toBe(false);
    expect((JSON.parse(outcome.text) as { items: unknown[] }).items).toHaveLength(2);
    const added = await t.toolbox.call('acadus_bib_add_references', { itemKeys: [SMITH_KEY] });
    expect(added.isError).toBe(false);
    const status = await t.toolbox.call('acadus_bib_status', {});
    expectResultShape('acadus_bib_status', JSON.parse(status.text));
    expect(t.platform.prompts.calls.filter((c) => c.method === 'confirm')).toEqual([]);
  });

  it('runs the citation check under a progress display and without a confirmation', async () => {
    const t = await boxed();
    await t.platform.settings.update('acadus.citations.mode', 'off', 'user');
    const outcome = await t.toolbox.call('acadus_check_citations', {});
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('The citation check is not configured');
    expect(t.platform.prompts.progress[0]?.options.title).toBe('Acadus: checking citations');
    expect(t.platform.prompts.calls.filter((c) => c.method === 'confirm')).toEqual([]);
  });

  it('rejects a missing required argument as invalid arguments', async () => {
    const t = await boxed();
    await expect(t.toolbox.call('acadus_zotero_search', {})).rejects.toThrow(/'query' is required/);
    await expect(t.toolbox.call('acadus_bib_add_references', { itemKeys: 'ABC' })).rejects.toThrow(
      /itemKeys must be an array/,
    );
  });

  it('returns a failed outcome as an error result with the Kotlin text', async () => {
    const t = await boxed();
    const outcome = await t.toolbox.call('acadus_bib_add_references', { itemKeys: [] });
    expect(outcome).toEqual({ text: 'Pass at least one Zotero item key.', isError: true });
  });
});
