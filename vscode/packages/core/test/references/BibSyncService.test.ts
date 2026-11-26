import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type BibSyncOptions,
  BibSyncService,
  parseBibEntries,
  PERSONAL_ZOTERO_LIBRARY,
  type ManuscriptLatex,
  type ZoteroItem,
  type ZoteroLibrary,
} from '../../src';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace } from '../helpers/c7Workspace';

const projects = useTempProjects();

const item: ZoteroItem = {
  key: 'ABCD1234',
  itemType: 'article',
  title: 'A Study of Things',
  creatorSummary: 'Smith',
  date: '2020',
  doi: '',
  library: PERSONAL_ZOTERO_LIBRARY,
};
const fetchedBibTex = '@article{smith2020study,\n  title = {A Study of Things}\n}';
const handEdited = '@article{smith2020study,\n  title = {Hand-edited title}\n}';

interface Setup {
  manuscriptRoot?: string;
  bibTexByKey?: Record<string, string>;
  rootDocumentDir?: string | null;
  sources?: string[];
  useFallback?: boolean;
}

async function setup(options: Setup = {}) {
  const project = await projects.create();
  const { workspace, platform } = createRealWorkspace(project.dir);
  await platform.settings.update(
    'acadus.manuscript.root',
    options.manuscriptRoot ?? '',
    'workspace',
  );
  const bibTexByKey = options.bibTexByKey ?? { [item.key]: fetchedBibTex };
  const rootDir =
    options.rootDocumentDir === undefined || options.rootDocumentDir === null
      ? undefined
      : path.join(project.dir, options.rootDocumentDir);
  const latex: ManuscriptLatex = {
    findRootDocument: async () =>
      rootDir === undefined ? undefined : path.join(rootDir, 'main.tex'),
    resolveIncludedFiles: async (root) => [root],
  };
  const sourcesText = options.sources ?? [];
  const bibOptions: BibSyncOptions = {
    fetchBibTex: async (i) => bibTexByKey[i.key] ?? null,
    ...(options.useFallback ? {} : { latex }),
  };
  if (!options.useFallback && sourcesText.length > 0 && rootDir !== undefined) {
    // Sources come from the documents seam: write them next to the root document.
    await mkdir(rootDir, { recursive: true });
    await writeFile(path.join(rootDir, 'main.tex'), sourcesText.join('\n'));
  }
  const service = new BibSyncService(workspace, bibOptions);
  return {
    project,
    workspace,
    platform,
    service,
    bib: path.join(project.dir, 'references.bib'),
    tracked: path.join(project.dir, '.acadus/zotero-references.json'),
    fresh: () => new BibSyncService(workspace, bibOptions),
  };
}

const readTracked = async (file: string): Promise<string> => readFile(file, 'utf8');

describe('BibSyncService', () => {
  it('testAddReferenceWritesEntryAndTracksIt', async () => {
    const t = await setup();
    const outcome = await t.service.addReference(item);
    expect(outcome).toEqual({
      success: true,
      message: 'Added smith2020study to references.bib.',
      needsConflictResolution: false,
    });
    expect(await readFile(t.bib, 'utf8')).toBe(`${fetchedBibTex}\n`);
    const tracked = await t.fresh().trackedReferences();
    expect(tracked).toHaveLength(1);
    expect(tracked[0]?.zoteroKey).toBe(item.key);
    expect(tracked[0]?.citeKey).toBe('smith2020study');
    expect(tracked[0]?.lastSyncedEntryText).toBe(fetchedBibTex);
  });

  it('testAddReferenceRecordsTheItemsLibraryForDisplay', async () => {
    const group: ZoteroLibrary = { id: '42', name: 'Some Group', isGroup: true };
    const t = await setup();
    await t.service.addReference({ ...item, library: group });
    const tracked = (await t.service.trackedReferences())[0];
    expect(tracked?.libraryId).toBe('42');
    expect(tracked?.libraryIsGroup).toBe(true);
    expect(tracked?.libraryName).toBe('Some Group');
  });

  it('testAddReferenceIsIdempotentForAnAlreadyTrackedItem', async () => {
    const t = await setup();
    await t.service.addReference(item);
    const outcome = await t.service.addReference(item);
    expect(outcome.success).toBe(true);
    expect(outcome.message).toBe('A Study of Things is already tracked.');
    expect(parseBibEntries(await readFile(t.bib, 'utf8'))).toHaveLength(1);
  });

  it('testAddReferenceFailsOnCiteKeyCollisionWithAnUntrackedEntry', async () => {
    const t = await setup();
    const existing = '@article{smith2020study,\n  title = {Unrelated pre-existing entry}\n}';
    await writeFile(t.bib, existing);
    const outcome = await t.service.addReference(item);
    expect(outcome.success).toBe(false);
    expect(outcome.message).toBe(
      "Citation key 'smith2020study' already exists in references.bib and isn't tracked by Acadus. " +
        'Resolve the key collision in Zotero (or the .bib file) before adding this item.',
    );
    expect(await t.service.trackedReferences()).toEqual([]);
    expect(await readFile(t.bib, 'utf8')).toBe(existing);
    await expect(stat(t.tracked)).rejects.toThrow();
  });

  it('testAddReferenceFailsWhenZoteroExportUnavailable', async () => {
    const t = await setup({ bibTexByKey: {} });
    const outcome = await t.service.addReference(item);
    expect(outcome).toEqual({
      success: false,
      message: 'Could not fetch a BibTeX export for A Study of Things from Zotero.',
      needsConflictResolution: false,
    });
  });

  it('fails with the unparseable message when the export has no entry', async () => {
    const t = await setup({ bibTexByKey: { [item.key]: 'just some text' } });
    const outcome = await t.service.addReference(item);
    expect(outcome.message).toBe(
      'Zotero returned an empty or unparseable BibTeX entry for A Study of Things.',
    );
  });

  it('testRemoveReferenceDeletesACleanEntry', async () => {
    const t = await setup();
    await t.service.addReference(item);
    const outcome = await t.service.removeReference('smith2020study');
    expect(outcome).toEqual({
      success: true,
      message: 'Removed smith2020study from references.bib.',
      needsConflictResolution: false,
    });
    expect(parseBibEntries(await readFile(t.bib, 'utf8'))).toEqual([]);
    expect(await t.service.trackedReferences()).toEqual([]);
  });

  it('testRemoveReferenceRefusesWhenEntryDriftedExternally', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, handEdited);
    const outcome = await t.service.removeReference('smith2020study');
    expect(outcome.success).toBe(false);
    expect(outcome.needsConflictResolution).toBe(true);
    expect(outcome.message).toBe(
      "'smith2020study' was edited outside Acadus. Resolve the conflict before removing it.",
    );
    expect(await t.service.trackedReferences()).toHaveLength(1);
    expect(await readFile(t.bib, 'utf8')).toContain('Hand-edited title');
  });

  it('testRemoveReferenceWithForceDeletesDespiteDrift', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, handEdited);
    const outcome = await t.service.removeReference('smith2020study', true);
    expect(outcome.success).toBe(true);
    expect(await t.service.trackedReferences()).toEqual([]);
    expect(parseBibEntries(await readFile(t.bib, 'utf8'))).toEqual([]);
  });

  it('untracks an entry that was already deleted from the file, and refuses an unknown key', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, '');
    expect((await t.service.removeReference('smith2020study')).success).toBe(true);
    expect(await t.service.trackedReferences()).toEqual([]);
    expect(await t.service.removeReference('nope')).toEqual({
      success: false,
      message: "'nope' is not tracked by Acadus.",
      needsConflictResolution: false,
    });
  });

  it('testDetectConflictsIsEmptyWhenNothingChanged', async () => {
    const t = await setup();
    await t.service.addReference(item);
    expect(await t.service.detectConflicts()).toEqual([]);
  });

  it('testDetectConflictsReportsModifiedExternally', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, handEdited);
    const conflicts = await t.service.detectConflicts();
    expect(conflicts).toEqual([
      {
        citeKey: 'smith2020study',
        kind: 'MODIFIED_EXTERNALLY',
        trackedText: fetchedBibTex,
        currentText: handEdited,
      },
    ]);
  });

  it('testDetectConflictsReportsDeletedExternally', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, '');
    const conflicts = await t.service.detectConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.kind).toBe('DELETED_EXTERNALLY');
    expect(conflicts[0]?.currentText).toBeNull();
  });

  it('counts a whitespace-only change and a CRLF conversion as a modification', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, fetchedBibTex.replace('{A', '{ A'));
    expect((await t.service.detectConflicts())[0]?.kind).toBe('MODIFIED_EXTERNALLY');
    await writeFile(t.bib, fetchedBibTex.replace(/\n/g, '\r\n'));
    expect((await t.service.detectConflicts())[0]?.kind).toBe('MODIFIED_EXTERNALLY');
  });

  it('compares with the last of two entries that share a cite key (ported as it is)', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, `${fetchedBibTex}\n\n${handEdited}\n`);
    expect((await t.service.detectConflicts())[0]?.kind).toBe('MODIFIED_EXTERNALLY');
  });

  it('testApplyConflictResolutionsRestoresADeletedEntryAndResyncsFingerprint', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, '');
    const [conflict] = await t.service.detectConflicts();
    await t.service.applyConflictResolutions(new Map([[conflict!.citeKey, conflict!.trackedText]]));
    expect(await readFile(t.bib, 'utf8')).toContain('smith2020study');
    expect(await t.service.detectConflicts()).toEqual([]);
  });

  it('testApplyConflictResolutionsDroppingTrackingRemovesEntryAndStopsTracking', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, handEdited);
    await t.service.applyConflictResolutions({ smith2020study: null });
    expect(parseBibEntries(await readFile(t.bib, 'utf8'))).toEqual([]);
    expect(await t.service.trackedReferences()).toEqual([]);
  });

  it('keeping the current text re-syncs the tracked text to it, trimmed', async () => {
    const t = await setup();
    await t.service.addReference(item);
    await writeFile(t.bib, handEdited);
    await t.service.applyConflictResolutions({ smith2020study: `  ${handEdited}\n` });
    expect(await t.service.detectConflicts()).toEqual([]);
    expect((await t.service.trackedReferences())[0]?.lastSyncedEntryText).toBe(handEdited);
    expect(await readFile(t.bib, 'utf8')).toBe(handEdited);
  });

  it('writes the .bib file and the sidecar even when the resolution changes nothing', async () => {
    const t = await setup();
    await t.service.addReference(item);
    const before = await readFile(t.bib, 'utf8');
    await t.service.applyConflictResolutions({});
    expect(await readFile(t.bib, 'utf8')).toBe(before);
    expect(await t.service.trackedReferences()).toHaveLength(1);
  });

  it('testAddReferencesBulkImportsAWholeCollectionInOneWrite', async () => {
    const itemB: ZoteroItem = {
      ...item,
      key: 'BBBB',
      itemType: 'book',
      title: 'Another Thing',
      creatorSummary: 'Doe',
      date: '2019',
    };
    const itemC: ZoteroItem = {
      ...item,
      key: 'CCCC',
      title: 'Unfetchable',
      creatorSummary: 'Nobody',
      date: '2018',
    };
    const t = await setup({
      bibTexByKey: {
        [item.key]: fetchedBibTex,
        BBBB: '@book{doe2019another,\n  title = {Another Thing}\n}',
        // itemC deliberately has no BibTeX export available.
      },
    });
    await t.service.addReference(itemB); // already tracked before the bulk call
    const outcomes = await t.service.addReferences([item, itemB, itemC]);
    expect(outcomes).toHaveLength(3);
    expect(outcomes[0]?.success).toBe(true);
    expect(outcomes[1]?.success).toBe(true);
    expect(outcomes[1]?.message).toContain('already tracked');
    expect(outcomes[2]?.success).toBe(false);
    const tracked = await t.service.trackedReferences();
    expect(tracked.map((r) => r.citeKey).sort()).toEqual(['doe2019another', 'smith2020study']);
    expect(parseBibEntries(await readFile(t.bib, 'utf8'))).toHaveLength(2);
  });

  it('testAddReferencesWithNoSuccessfulItemsDoesNotWriteFiles', async () => {
    const t = await setup({ bibTexByKey: {} });
    const outcomes = await t.service.addReferences([item]);
    expect(outcomes[0]?.success).toBe(false);
    await expect(stat(t.bib)).rejects.toThrow();
    await expect(stat(t.tracked)).rejects.toThrow();
  });

  it('counts items added earlier in a batch for the collision and tracking checks of later ones', async () => {
    const same = { ...item, key: 'OTHER' };
    const t = await setup({ bibTexByKey: { [item.key]: fetchedBibTex, OTHER: fetchedBibTex } });
    const outcomes = await t.service.addReferences([item, item, same]);
    expect(outcomes.map((o) => o.success)).toEqual([true, true, false]);
    expect(outcomes[1]?.message).toContain('already tracked');
    expect(outcomes[2]?.message).toContain("Citation key 'smith2020study' already exists");
  });

  it('returns outcomes in input order for an empty batch too', async () => {
    const t = await setup();
    expect(await t.service.addReferences([])).toEqual([]);
    await expect(stat(t.bib)).rejects.toThrow();
  });

  it('serializes concurrent adds', async () => {
    const itemB: ZoteroItem = { ...item, key: 'BBBB', title: 'B' };
    const t = await setup({
      bibTexByKey: { [item.key]: fetchedBibTex, BBBB: '@book{doe2019another,\n  title = {B}\n}' },
    });
    await Promise.all([t.service.addReference(item), t.service.addReference(itemB)]);
    expect(
      parseBibEntries(await readFile(t.bib, 'utf8'))
        .map((e) => e.citeKey)
        .sort(),
    ).toEqual(['doe2019another', 'smith2020study']);
    expect(await t.service.trackedReferences()).toHaveLength(2);
  });

  describe('where the .bib file lives', () => {
    it('testBibFileIsWrittenUnderTheRootDocumentsDirectoryWhenOneExists', async () => {
      const t = await setup({ rootDocumentDir: 'paper' });
      await t.service.addReference(item);
      await expect(stat(t.bib)).rejects.toThrow();
      expect((await stat(path.join(t.project.dir, 'paper/references.bib'))).isFile()).toBe(true);
    });

    it('testBibFileFallsBackToManuscriptRootWhenNoRootDocumentExists', async () => {
      const t = await setup({ manuscriptRoot: 'paper', rootDocumentDir: null });
      await t.service.addReference(item);
      expect((await stat(path.join(t.project.dir, 'paper/references.bib'))).isFile()).toBe(true);
    });

    it('testBibFileFallsBackToProjectRootWhenNeitherRootDocumentNorManuscriptRootExist', async () => {
      const t = await setup({ rootDocumentDir: null });
      await t.service.addReference(item);
      expect((await stat(t.bib)).isFile()).toBe(true);
    });

    it('uses the configured file name, and references.bib when it is blank', async () => {
      const t = await setup({ rootDocumentDir: 'paper' });
      await t.platform.settings.update('acadus.zotero.bibPath', 'lib/mine.bib', 'workspace');
      await t.service.addReference(item);
      expect(await t.service.bibFilePath()).toBe(path.join(t.project.dir, 'paper/lib/mine.bib'));
      expect((await stat(path.join(t.project.dir, 'paper/lib/mine.bib'))).isFile()).toBe(true);
      await t.platform.settings.update('acadus.zotero.bibPath', '  ', 'workspace');
      expect(await t.service.bibFilePath()).toBe(path.join(t.project.dir, 'paper/references.bib'));
    });

    it('works in a project folder with spaces and non-ASCII characters', async () => {
      const project = await projects.create(undefined, { hostileName: true });
      const { workspace, platform } = createRealWorkspace(project.dir);
      await platform.settings.update('acadus.manuscript.root', '', 'workspace');
      const service = new BibSyncService(workspace, { fetchBibTex: async () => fetchedBibTex });
      await service.addReference(item);
      expect(await readFile(path.join(project.dir, 'references.bib'), 'utf8')).toBe(
        `${fetchedBibTex}\n`,
      );
    });
  });

  describe('bibliography declaration', () => {
    it('testBibliographyFilesAreTheDeclaredOnesThatExist', async () => {
      const t = await setup({
        rootDocumentDir: 'paper',
        sources: ['\\bibliography{refs,missing}'],
      });
      await writeFile(path.join(t.project.dir, 'paper/refs.bib'), '@misc{a, title={A}}');
      expect(await t.service.bibliographyFiles()).toEqual([
        path.join(t.project.dir, 'paper/refs.bib'),
      ]);
    });

    it('keeps an absolute declared path', async () => {
      const t = await setup({ rootDocumentDir: 'paper' });
      const elsewhere = path.join(t.project.dir, 'shared.bib');
      await writeFile(elsewhere, '@misc{a, title={A}}');
      const service = new BibSyncService(t.workspace, {
        latex: {
          findRootDocument: async () => path.join(t.project.dir, 'paper/main.tex'),
          resolveIncludedFiles: async () => [path.join(t.project.dir, 'paper/main.tex')],
        },
      });
      await mkdir(path.join(t.project.dir, 'paper'), { recursive: true });
      await writeFile(path.join(t.project.dir, 'paper/main.tex'), `\\addbibresource{${elsewhere}}`);
      expect(await service.bibliographyFiles()).toEqual([elsewhere]);
    });

    it('testBibliographyFilesFallBackToTheZoteroBibAndAreEmptyWithoutOne', async () => {
      const t = await setup();
      expect(await t.service.bibliographyFiles()).toEqual([]);
      await writeFile(t.bib, '@misc{a, title={A}}');
      expect(await t.fresh().bibliographyFiles()).toEqual([t.bib]);
    });

    it('testIsBibliographyDeclaredIsUndeterminedWhenNoRootDocumentIsFound', async () => {
      const t = await setup({ rootDocumentDir: null });
      expect(await t.service.isBibliographyDeclared()).toBe(true);
    });

    it('testIsBibliographyDeclaredReflectsTheManuscriptSources', async () => {
      const declared = await setup({
        rootDocumentDir: 'paper',
        sources: ['\\bibliography{references}'],
      });
      const notDeclared = await setup({
        rootDocumentDir: 'paper',
        sources: ['\\documentclass{article}'],
      });
      expect(await declared.service.isBibliographyDeclared()).toBe(true);
      expect(await notDeclared.service.isBibliographyDeclared()).toBe(false);
    });
  });

  describe('REF-11: the tracked-reference sidecar', () => {
    const entry = (key: string): string => `@article{${key},\n  title = {T ${key}}\n}`;

    it('writes the layout of the Kotlin pretty printer: 4 spaces, default library fields left out, no trailing newline', async () => {
      const t = await setup();
      await t.service.addReference(item);
      const expected =
        '[\n' +
        '    {\n' +
        '        "zoteroKey": "ABCD1234",\n' +
        '        "citeKey": "smith2020study",\n' +
        '        "lastSyncedEntryText": "@article{smith2020study,\\n  title = {A Study of Things}\\n}"\n' +
        '    }\n' +
        ']';
      expect(await readTracked(t.tracked)).toBe(expected);
    });

    it('writes the three library fields for an item of a group library', async () => {
      const t = await setup();
      await t.service.addReference({
        ...item,
        library: { id: '42', name: 'Some Group', isGroup: true },
      });
      expect(await readTracked(t.tracked)).toBe(
        '[\n' +
          '    {\n' +
          '        "zoteroKey": "ABCD1234",\n' +
          '        "citeKey": "smith2020study",\n' +
          '        "lastSyncedEntryText": "@article{smith2020study,\\n  title = {A Study of Things}\\n}",\n' +
          '        "libraryId": "42",\n' +
          '        "libraryIsGroup": true,\n' +
          '        "libraryName": "Some Group"\n' +
          '    }\n' +
          ']',
      );
    });

    it('adding a reference changes only the new object, and the existing ones keep their layout', async () => {
      const t = await setup({ bibTexByKey: { [item.key]: fetchedBibTex, G1: entry('g1') } });
      await t.service.addReference(item);
      const before = await readTracked(t.tracked);
      await t.service.addReference({
        ...item,
        key: 'G1',
        title: 'G',
        library: { id: '7', name: 'Lab', isGroup: true },
      });
      const after = await readTracked(t.tracked);
      const objects = (JSON.parse(after) as unknown[]).length;
      expect(objects).toBe(2);
      expect(after.startsWith(before.slice(0, before.lastIndexOf('\n    }')))).toBe(true);
      expect(after.endsWith('\n]')).toBe(true);
    });

    it('reads both the full and the default-omitted form', async () => {
      const t = await setup();
      await mkdir(path.dirname(t.tracked), { recursive: true });
      await writeFile(
        t.tracked,
        JSON.stringify([
          { zoteroKey: 'A', citeKey: 'a', lastSyncedEntryText: entry('a') },
          {
            zoteroKey: 'B',
            citeKey: 'b',
            lastSyncedEntryText: entry('b'),
            libraryId: '9',
            libraryIsGroup: true,
            libraryName: 'G',
          },
          {
            zoteroKey: 'C',
            citeKey: 'c',
            lastSyncedEntryText: entry('c'),
            libraryId: '0',
            libraryIsGroup: false,
            libraryName: 'My Library',
          },
        ]),
      );
      const tracked = await t.service.trackedReferences();
      expect(tracked.map((r) => [r.citeKey, r.libraryId, r.libraryIsGroup, r.libraryName])).toEqual(
        [
          ['a', '0', false, 'My Library'],
          ['b', '9', true, 'G'],
          ['c', '0', false, 'My Library'],
        ],
      );
    });

    it('FIXED: a file with extra fields does not read as empty, and its extras survive the next write', async () => {
      const t = await setup({ bibTexByKey: { [item.key]: fetchedBibTex } });
      await mkdir(path.dirname(t.tracked), { recursive: true });
      await writeFile(t.bib, `${entry('a')}\n`);
      await writeFile(
        t.tracked,
        JSON.stringify(
          [
            {
              zoteroKey: 'A',
              citeKey: 'a',
              lastSyncedEntryText: entry('a'),
              addedAt: '2026-01-01',
              note: { x: [1, 2] },
            },
          ],
          null,
          2,
        ),
      );
      expect(await t.service.trackedReferences()).toHaveLength(1);
      // The next add rewrites the file: the old record and its extra fields stay.
      await t.service.addReference(item);
      const written = JSON.parse(await readTracked(t.tracked)) as Record<string, unknown>[];
      expect(written).toHaveLength(2);
      expect(written[0]).toEqual({
        zoteroKey: 'A',
        citeKey: 'a',
        lastSyncedEntryText: entry('a'),
        addedAt: '2026-01-01',
        note: { x: [1, 2] },
      });
      expect(await t.service.detectConflicts()).toEqual([]);
    });

    it('reads a missing file, malformed JSON and a wrong shape as empty (ported as it is)', async () => {
      const t = await setup();
      expect(await t.service.trackedReferences()).toEqual([]);
      await mkdir(path.dirname(t.tracked), { recursive: true });
      await writeFile(t.tracked, '{not json');
      expect(await t.service.trackedReferences()).toEqual([]);
      await writeFile(t.tracked, '{"zoteroKey":"A"}');
      expect(await t.service.trackedReferences()).toEqual([]);
      await writeFile(t.tracked, '[{"zoteroKey":"A","citeKey":"a"}]');
      expect(await t.service.trackedReferences()).toEqual([]);
      await writeFile(
        t.tracked,
        '[{"zoteroKey":"A","citeKey":"a","lastSyncedEntryText":"x","libraryIsGroup":"yes"}]',
      );
      expect(await t.service.trackedReferences()).toEqual([]);
      await writeFile(t.tracked, '');
      expect(await t.service.trackedReferences()).toEqual([]);
    });

    it('writes an empty list as [] when the last reference is removed', async () => {
      const t = await setup();
      await t.service.addReference(item);
      await t.service.removeReference('smith2020study');
      expect(await readTracked(t.tracked)).toBe('[]');
    });

    it('escapes control characters and keeps non-ASCII characters as they are', async () => {
      const text = '@article{k,\r\n  title = {Ü 项目 😀 \t "q" \\ }\r\n}';
      const t = await setup({ bibTexByKey: { [item.key]: text } });
      await t.service.addReference(item);
      const written = await readTracked(t.tracked);
      expect(written).toContain('Ü 项目 😀 \\t \\"q\\" \\\\ }\\r\\n}');
      expect((await t.service.trackedReferences())[0]?.lastSyncedEntryText).toBe(text);
    });

    it('leaves no temporary file behind', async () => {
      const t = await setup();
      await t.service.addReference(item);
      const { readdir } = await import('node:fs/promises');
      expect((await readdir(path.dirname(t.tracked))).filter((n) => n.endsWith('.tmp'))).toEqual(
        [],
      );
    });
  });

  describe('line endings in the .bib file', () => {
    it('keeps the CRLF and a @string block of untouched entries when adding and removing another', async () => {
      const t = await setup();
      const crlf = '@string{acm = "ACM"}\r\n\r\n@book{keep,\r\n  title = {Keep}\r\n}\r\n';
      await writeFile(t.bib, crlf);
      await t.service.addReference(item);
      const added = await readFile(t.bib, 'utf8');
      expect(added.startsWith(crlf.trimEnd())).toBe(true);
      await t.service.removeReference('smith2020study');
      const removed = await readFile(t.bib, 'utf8');
      expect(removed.startsWith(crlf.trimEnd())).toBe(true);
      expect(parseBibEntries(removed).map((e) => e.citeKey)).toEqual(['keep']);
    });
  });

  describe('the review of conflicts', () => {
    it('labels each conflict, with the current text as current and the tracked text as incoming', async () => {
      const t = await setup({
        bibTexByKey: { [item.key]: fetchedBibTex, K2: '@misc{second,\n  title = {S}\n}' },
      });
      await t.service.addReference(item);
      await t.service.addReference({ ...item, key: 'K2', title: 'S' });
      await writeFile(t.bib, `${handEdited}\n`);
      const conflicts = await t.service.detectConflicts();
      const request = BibSyncService.conflictReview(conflicts);
      expect(request.files).toEqual([
        { path: 'smith2020study (modified)', current: handEdited, incoming: fetchedBibTex },
        { path: 'second (deleted)', current: null, incoming: '@misc{second,\n  title = {S}\n}' },
      ]);
    });

    it('applies what the review returns: accepted restores the tracked text, unaccepted keeps the current text or stops tracking', async () => {
      const t = await setup({
        bibTexByKey: { [item.key]: fetchedBibTex, K2: '@misc{second,\n  title = {S}\n}' },
      });
      await t.service.addReference(item);
      await t.service.addReference({ ...item, key: 'K2', title: 'S' });
      await writeFile(t.bib, `${handEdited}\n`);
      t.platform.prompts.willReview((request) => ({
        files: request.files.map((f) => ({
          path: f.path,
          // Accept the first (restore), keep the second as it is now (deleted: stop tracking).
          content: f.path.startsWith('smith') ? f.incoming : f.current,
          hunks: [],
          accepted: f.path.startsWith('smith'),
        })),
      }));
      expect(await t.service.reviewConflicts()).toBe(2);
      expect(await readFile(t.bib, 'utf8')).toBe(`${fetchedBibTex}\n`);
      expect((await t.service.trackedReferences()).map((r) => r.citeKey)).toEqual([
        'smith2020study',
      ]);
      expect(await t.service.detectConflicts()).toEqual([]);
    });

    it('does nothing when the review is discarded or when there are no conflicts', async () => {
      const t = await setup();
      expect(await t.service.reviewConflicts()).toBe(0);
      await t.service.addReference(item);
      await writeFile(t.bib, handEdited);
      t.platform.prompts.willReview(undefined);
      expect(await t.service.reviewConflicts()).toBeUndefined();
      expect(await readFile(t.bib, 'utf8')).toBe(handEdited);
      expect(await t.service.detectConflicts()).toHaveLength(1);
    });
  });

  describe('the root document lookup when no LaTeX engine is registered', () => {
    it('finds the root document by its documentclass and puts the bib file next to it', async () => {
      const project = await projects.create(undefined, {
        files: {
          'notes/todo.tex': '\\section{x}',
          'paper/main.tex': '\\documentclass{article}\\input{sections/intro}',
          'paper/sections/intro.tex': '\\bibliography{refs}',
          'paper/refs.bib': '@misc{a, title={A}}',
        },
      });
      const { workspace } = createRealWorkspace(project.dir);
      const service = new BibSyncService(workspace, { fetchBibTex: async () => fetchedBibTex });
      expect(await service.bibFilePath()).toBe(path.join(project.dir, 'paper/references.bib'));
      expect(await service.bibliographyFiles()).toEqual([path.join(project.dir, 'paper/refs.bib')]);
      expect(await service.isBibliographyDeclared()).toBe(false);
    });

    it('uses the configured root document', async () => {
      const project = await projects.create(undefined, {
        files: {
          'a/main.tex': '\\documentclass{article}',
          'b/root.tex': '\\documentclass{article}\\bibliography{references}',
        },
      });
      const { workspace, platform } = createRealWorkspace(project.dir);
      await platform.settings.update('acadus.latex.rootDocument', 'b/root.tex', 'workspace');
      const service = new BibSyncService(workspace, { fetchBibTex: async () => fetchedBibTex });
      expect(await service.bibFilePath()).toBe(path.join(project.dir, 'b/references.bib'));
      expect(await service.isBibliographyDeclared()).toBe(true);
    });

    it('prefers a document in the manuscript folder and skips hidden and node_modules folders', async () => {
      const project = await projects.create(undefined, {
        files: {
          '.hidden/x.tex': '\\documentclass{article}',
          'node_modules/p/y.tex': '\\documentclass{article}',
          'aaa/other.tex': '\\documentclass{article}',
          'paper/main.tex': '\\documentclass{article}',
        },
      });
      const { workspace, platform } = createRealWorkspace(project.dir);
      await platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
      const service = new BibSyncService(workspace, { fetchBibTex: async () => fetchedBibTex });
      expect(await service.bibFilePath()).toBe(path.join(project.dir, 'paper/references.bib'));
    });

    it('handles include cycles and missing includes', async () => {
      const project = await projects.create(undefined, {
        files: {
          'main.tex': '\\documentclass{article}\\input{a}\\input{missing}',
          'a.tex': '\\input{main}\\input{b.tex}',
          'b.tex': '\\addbibresource{x.bib}',
        },
      });
      const { workspace, platform } = createRealWorkspace(project.dir);
      await platform.settings.update('acadus.manuscript.root', '', 'workspace');
      await writeFile(path.join(project.dir, 'x.bib'), '@misc{a, title={A}}');
      const service = new BibSyncService(workspace, { fetchBibTex: async () => fetchedBibTex });
      expect(await service.bibliographyFiles()).toEqual([path.join(project.dir, 'x.bib')]);
    });
  });
});
