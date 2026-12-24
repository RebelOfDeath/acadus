import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  CancelledError,
  KB_INSTALL_COMMAND,
  NO_BIBLIOGRAPHY,
  ToolError,
  citeEntryLine,
  citeProblems,
  describeCiteEntry,
  operation,
  registerReferencesServices,
  runCitationCheck,
  summarizeCiteReport,
} from '../../src';
import { registerConfigServices } from '../../src/config';
import { KnowledgeBaseError, registerKbServices } from '../../src/kb';
import { ReferencesOps } from '../../src/ops/ReferencesOps';
import { type FakeCli, writeFakeCli } from '../../src/testing';
import { type KbTestWorkspace, kbWorkspace, tempDir } from './support';

const BIB =
  '@article{smith2020study,\n  title={A study}\n}\n\n@article{lee2019wrong,\n  title={Wrong}\n}\n';

/**
 * A scripted `acadus-kb` that answers `--version`, `cite-check --help` and `cite-check FILE --json` as the
 * file `mode` next to it says: `clean`, `issues`, `usage`, `garbage`, or `sleep` (for cancelling).
 */
async function citeKb(
  dir: string,
  options: { version?: string; citeCheck?: boolean } = {},
): Promise<FakeCli> {
  const version = options.version ?? '3.0.0';
  const body = `
const path = require('node:path');
const here = path.dirname(process.argv[1]);
let rest = args.slice();
if (rest[0] === '--version') { console.log('acadus-kb ${version}'); process.exit(0); }
if (rest[0] === 'cite-check' && rest[1] === '--help') {
  if (!${options.citeCheck ?? true}) { console.error("acadus-kb: error: argument command: invalid choice: 'cite-check'"); process.exit(2); }
  console.log('usage: acadus-kb cite-check [-h] file'); process.exit(0);
}
if (rest[0] === '--kb') rest = rest.slice(2);
if (rest[0] === '-q') rest = rest.slice(1);
const mode = fs.existsSync(path.join(here, 'mode')) ? fs.readFileSync(path.join(here, 'mode'), 'utf8').trim() : 'clean';
const bib = rest[1];
if (mode === 'usage' || !fs.existsSync(bib)) { console.error('acadus-kb cite-check: no such file: ' + bib); process.exit(2); }
if (mode === 'garbage') { console.log('something unexpected'); process.exit(0); }
if (mode === 'sleep') { fs.writeFileSync(path.join(here, 'started'), '1'); setTimeout(() => {}, 60000); return; }
const entries = [{ key: 'smith2020study', type: 'article', status: 'verified', reason: 'found by its DOI in Crossref', differences: [], found: { title: 'A study' }, kb: { in_kb: true, paper_id: 'smith2020study-abc123' } }];
if (mode === 'issues') {
  entries.push({ key: 'lee2019wrong', type: 'article', status: 'mismatch', reason: 'found by its DOI in Crossref, but the year, authors differ',
    differences: [{ field: 'year', bib: '2018', found: 2019 }, { field: 'authors', bib: ['Lee, A.'], found: ['Park, B.'] }], found: { title: 'Wrong year' }, kb: null });
  entries.push({ key: 'ghost2021', type: 'inproceedings', status: 'not_found', reason: 'No record in OpenAlex or Crossref matches the title, an author, and the year',
    differences: [], found: null, closest: { title: 'A ghostly paper', year: 2020, source: 'openalex', similarity: 0.71 }, kb: null });
}
const bad = mode === 'issues' ? 1 : 0;
console.log(JSON.stringify({ status: bad ? 'issues' : 'success', file: bib, offline: rest.includes('--offline'), knowledge_base: null,
  summary: { total: entries.length, verified: 1, mismatch: bad, not_found: bad, skipped: 0, in_kb: null, lookup_errors: 0, offline_misses: 0 }, entries }));
process.exit(bad);
`;
  return writeFakeCli(dir, 'acadus-kb', { body });
}

const setMode = (fake: FakeCli, mode: string): Promise<void> =>
  writeFile(path.join(path.dirname(fake.path), 'mode'), mode);

/** The check calls of the fake, without the `--version` and `--help` probes. */
async function checks(fake: FakeCli): Promise<string[][]> {
  return (await fake.invocations()).map((i) => i.args).filter((a) => a.includes('--json'));
}

async function setup(
  options: { version?: string; citeCheck?: boolean; kbFolder?: boolean } = {},
): Promise<{ t: KbTestWorkspace; fake: FakeCli; bib: string }> {
  const dir = await tempDir('cite-tool-');
  const fake = await citeKb(dir, options);
  const t = await kbWorkspace({
    executable: fake.path,
    files: {
      'refs.bib': BIB,
      ...(options.kbFolder ? { 'literature/acadus-kb.toml': '[kb]\nname = "T"\n' } : {}),
    },
    registrations: [registerConfigServices, registerKbServices, registerReferencesServices],
  });
  return { t, fake, bib: path.join(t.root, 'refs.bib') };
}

async function rejection(work: Promise<unknown>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected a rejection');
}

describe('Check Citations: acadus-kb cite-check', () => {
  it('reports a clean bibliography with no problems', async () => {
    const { t, fake, bib } = await setup();
    const { file, report } = await runCitationCheck(t.workspace, { bib });
    expect(file).toBe(bib);
    expect(report.status).toBe('success');
    expect(citeProblems(report)).toEqual([]);
    expect(summarizeCiteReport(report)).toBe('All 1 entries checked: 1 verified, no problems.');
    expect(report.entries[0]?.inKb).toBe(true);
    expect(report.entries[0]?.paperId).toBe('smith2020study-abc123');
    expect((await checks(fake))[0]).toEqual(['-q', 'cite-check', bib, '--json']);
  });

  it('reports mismatches with the differing fields and not_found entries with the closest match', async () => {
    const { t, fake, bib } = await setup();
    await setMode(fake, 'issues');
    const { report } = await runCitationCheck(t.workspace, { bib });
    expect(report.status).toBe('issues');
    const problems = citeProblems(report);
    expect(problems.map((p) => p.key)).toEqual(['lee2019wrong', 'ghost2021']);
    expect(problems[0]?.differences).toEqual([
      { field: 'year', bib: '2018', found: '2019' },
      { field: 'authors', bib: 'Lee, A.', found: 'Park, B.' },
    ]);
    expect(describeCiteEntry(problems[0]!)).toBe(
      'lee2019wrong: year is 2018 in the bibliography, 2019 in the record; authors is Lee, A. in the bibliography, Park, B. in the record',
    );
    expect(problems[1]?.closestTitle).toBe('A ghostly paper (2020)');
    expect(describeCiteEntry(problems[1]!)).toMatch(/Closest match: A ghostly paper \(2020\)\.$/);
    expect(summarizeCiteReport(report)).toContain('1 with differences, 1 not found');
  });

  it('passes --kb when a local knowledge base exists, and not otherwise', async () => {
    const withKb = await setup({ kbFolder: true });
    await runCitationCheck(withKb.t.workspace, { bib: withKb.bib });
    expect((await checks(withKb.fake))[0]).toEqual([
      '--kb',
      path.join(withKb.t.root, 'literature'),
      '-q',
      'cite-check',
      withKb.bib,
      '--json',
    ]);
    const without = await setup();
    await runCitationCheck(without.t.workspace, { bib: without.bib });
    expect((await checks(without.fake))[0]).not.toContain('--kb');
  });

  it('forwards offline and only', async () => {
    const { t, fake, bib } = await setup();
    await runCitationCheck(t.workspace, {
      bib,
      offline: true,
      only: ['smith2020study', 'lee2019wrong'],
    });
    expect((await checks(fake))[0]).toEqual([
      '-q',
      'cite-check',
      bib,
      '--json',
      '--offline',
      '--only',
      'smith2020study',
      'lee2019wrong',
    ]);
  });

  it('finds the bibliography the way the old action did: the declared file, else the Zotero file, else any', async () => {
    const { t, fake, bib } = await setup();
    // No root document and no references.bib: nothing is declared, so the project's own .bib file is used.
    expect((await runCitationCheck(t.workspace)).file).toBe(bib);
    await rm(bib);
    expect((await rejection(runCitationCheck(t.workspace))).message).toBe(NO_BIBLIOGRAPHY);
    const zotero = path.join(t.root, t.settings.get('acadus.manuscript.root'), 'references.bib');
    await mkdir(path.dirname(zotero), { recursive: true });
    await writeFile(zotero, BIB);
    const { file } = await runCitationCheck(t.workspace);
    expect(file).toBe(zotero);
    expect((await checks(fake)).length).toBe(2);
  });

  it('turns a usage error into a message with acadus-kb own words', async () => {
    const { t, fake, bib } = await setup();
    await setMode(fake, 'usage');
    const error = await rejection(runCitationCheck(t.workspace, { bib }));
    expect(error).toBeInstanceOf(KnowledgeBaseError);
    expect(error.message).toContain('no such file');
  });

  it('does not take output that is no report for a clean result', async () => {
    const { t, fake, bib } = await setup();
    await setMode(fake, 'garbage');
    const error = await rejection(runCitationCheck(t.workspace, { bib }));
    expect(error.message).toMatch(/^Check Citations failed/);
  });

  it('names the install command when acadus-kb is missing, and runs nothing', async () => {
    const { t, fake, bib } = await setup();
    await t.settings.update(
      'acadus.knowledgeBase.executablePath',
      path.join(t.toolDir, 'missing'),
      'user',
    );
    const error = await rejection(runCitationCheck(t.workspace, { bib }));
    expect(error).toBeInstanceOf(KnowledgeBaseError);
    expect(error.message).toContain(KB_INSTALL_COMMAND);
    expect(await checks(fake)).toEqual([]);
  });

  it('says an acadus-kb before 3.0.0, or one without the command, has no cite-check command', async () => {
    const old = await setup({ version: '2.0.0' });
    expect(await old.t.kb.citeCheckProblem()).toContain('has no cite-check command');
    const bare = await setup({ citeCheck: false });
    expect(await bare.t.kb.citeCheckProblem()).toContain('uv tool upgrade acadus-kb');
    expect(await bare.t.kb.citeCheckProblem()).toContain('needs acadus-kb 3.0.0 or later');
    const good = await setup();
    expect(await good.t.kb.citeCheckProblem()).toBeUndefined();
  });

  it('stops the process and rejects when cancelled', async () => {
    const { t, fake, bib } = await setup();
    await setMode(fake, 'sleep');
    const source = new CancellationTokenSource();
    const started = path.join(path.dirname(fake.path), 'started');
    const work = rejection(
      runCitationCheck(t.workspace, { bib }, operation({ token: source.token })),
    );
    for (let i = 0; i < 400; i++) {
      if (
        await stat(started).then(
          () => true,
          () => false,
        )
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const before = Date.now();
    source.cancel();
    const error = await work;
    expect(error).toBeInstanceOf(CancelledError);
    expect(Date.now() - before).toBeLessThan(15_000);
    await rm(started, { force: true });
  });
});

describe('acadus_check_citations: ReferencesOps.checkCitations', () => {
  it('returns acadus-kb own JSON', async () => {
    const { t, fake } = await setup();
    await setMode(fake, 'issues');
    const result = await new ReferencesOps(t.workspace).checkCitations(
      'refs.bib',
      false,
      [],
      operation({}),
    );
    expect(result.status).toBe('issues');
    expect(result.knowledge_base).toBeNull();
    expect(result.file).toBe(path.join(t.root, 'refs.bib'));
    expect((result.summary as { total: number }).total).toBe(3);
    expect((result.entries as { status: string }[]).map((e) => e.status)).toEqual([
      'verified',
      'mismatch',
      'not_found',
    ]);
  });

  it('refuses a path outside the project and reports errors as tool errors', async () => {
    const { t, fake } = await setup();
    const ops = new ReferencesOps(t.workspace);
    await expect(
      ops.checkCitations('../outside.bib', false, [], operation({})),
    ).rejects.toBeInstanceOf(ToolError);
    await setMode(fake, 'usage');
    const error = await rejection(ops.checkCitations(null, false, [], operation({})));
    expect(error).toBeInstanceOf(ToolError);
    await mkdir(path.join(t.root, 'x'), { recursive: true });
    await t.settings.update(
      'acadus.knowledgeBase.executablePath',
      path.join(t.toolDir, 'missing'),
      'user',
    );
    expect(
      (await rejection(ops.checkCitations('refs.bib', false, [], operation({})))).message,
    ).toContain(KB_INSTALL_COMMAND);
  });
});

describe('citeEntryLine', () => {
  it('finds the line of the entry start', () => {
    const text = '% comment\n@article{a,\n  title={A}\n}\n\n@Book { b-2 ,\n  title={B}\n}\n';
    expect(citeEntryLine(text, 'a')).toBe(2);
    expect(citeEntryLine(text, 'b-2')).toBe(6);
    expect(citeEntryLine(text, 'c')).toBeUndefined();
    expect(citeEntryLine('@article{a.b,\n}', 'a.b')).toBe(1);
  });
});
