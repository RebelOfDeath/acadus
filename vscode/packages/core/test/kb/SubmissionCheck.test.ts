import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ProvenanceGraphServiceKey,
  RESULTS_NOT_CHECKED,
  parseSubmissionReport,
  runSubmissionCheck,
  submissionJson,
  submissionPlace,
  submissionVenues,
  summarizeSubmission,
} from '../../src';
import { registerConfigServices } from '../../src/config';
import { registerGitServices } from '../../src/git';
import { registerGraphServices } from '../../src/graph';
import { registerGroundingServices } from '../../src/grounding';
import { registerKbServices } from '../../src/kb';
import type { JsonObject } from '../../src/kb/jsonAccess';
import { LaTeXPdfSyncServiceKey, registerLatexServices } from '../../src/latex';
import { registerManifestServices } from '../../src/manifest';
import { registerPythonServices } from '../../src/python';
import { registerRecordServices } from '../../src/records';
import { registerRunFormatServices } from '../../src/runformat';
import { registerStalenessServices } from '../../src/staleness';
import { type FakeCli, writeFakeCli } from '../../src/testing';
import { kbWorkspace, tempDir } from './support';

const FIXTURE = path.join(__dirname, '../../../test-fixtures/fixtures/submit-check/report.json');
const fixture = (): JsonObject => JSON.parse(readFileSync(FIXTURE, 'utf8')) as JsonObject;

/** A scripted `acadus-kb` that lists two venues and prints the shared report for the manuscript's folder. */
async function submitKb(dir: string, has = true): Promise<FakeCli> {
  const body = `
const path = require('node:path');
let rest = args.slice();
if (rest[0] === '--version') { console.log('acadus-kb 3.2.0'); process.exit(0); }
if (rest[0] === '-q') rest = rest.slice(1);
if (!${has} || rest[0] !== 'submit-check') { console.error("acadus-kb: error: argument command: invalid choice: 'submit-check'"); process.exit(2); }
if (rest[1] === '--help') { console.log('usage: acadus-kb submit-check [-h] file'); process.exit(0); }
if (rest.includes('--venues')) {
  console.log(JSON.stringify({ status: 'success', guess: 'icml-2027', venues: [
    { id: 'neurips-2026', name: 'NeurIPS 2026, main track submission', year: 2026, read: '2026-12-24', old: true },
    { id: 'icml-2027', name: 'ICML 2027, submission', year: 2027, read: '2026-12-24', old: false } ] }));
  process.exit(0);
}
if (rest.includes('--venue=nope')) { console.error("acadus-kb submit-check: no rules for the venue 'nope'"); process.exit(2); }
const report = JSON.parse(fs.readFileSync(${JSON.stringify(FIXTURE)}, 'utf8'));
const folder = path.dirname(rest[1]);
report.project = path.basename(folder) === 'paper' ? path.dirname(folder) : folder;
report.files = ['paper/main.tex'];
console.log(JSON.stringify(report));
process.exit(1);
`;
  return writeFakeCli(dir, 'acadus-kb', { body });
}

const MANIFEST = `version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: []
    artifacts:
      - { id: ours, kind: value, path: results/m.json, selector: "$.ours" }
      - { id: base, kind: value, path: results/m.json, selector: "$.base" }
`;
const MAIN = `\\documentclass{article}
\\begin{document}
% acadus:holds base > ours
The baseline is better.
\\end{document}
`;

async function setup(options: { has?: boolean; manifest?: boolean } = {}) {
  const fake = await submitKb(await tempDir('submit-kb-'), options.has ?? true);
  const t = await kbWorkspace({
    executable: fake.path,
    files: {
      'paper/main.tex': MAIN,
      'scripts/train.py': '',
      'results/m.json': '{"ours": 2, "base": 1}',
      ...((options.manifest ?? true) ? { '.acadus/manifest.yaml': MANIFEST } : {}),
    },
    registrations: [
      registerConfigServices,
      registerKbServices,
      registerGitServices,
      registerRunFormatServices,
      registerRecordServices,
      registerManifestServices,
      registerGraphServices,
      registerStalenessServices,
      registerLatexServices,
      registerGroundingServices,
      registerPythonServices,
    ],
  });
  if (options.manifest ?? true) await t.workspace.get(ProvenanceGraphServiceKey).rebuild();
  return { t, fake };
}

const runs = async (fake: FakeCli): Promise<string[][]> =>
  (await fake.invocations()).map((i) => i.args).filter((a) => a.includes('--json'));

describe('the submission report', () => {
  it('reads the report shared with acadus-kb and the JetBrains plugin, and writes it back', () => {
    const report = parseSubmissionReport(fixture());
    if (report === undefined) throw new Error('not parsed');
    expect(report.findings.map((f) => f.label)).toEqual([
      'wrong',
      'looks_wrong',
      'could_not_verify',
    ]);
    expect(report.findings.map(submissionPlace)).toEqual([
      'page 1',
      'main.tex:7',
      'references.bib:1',
    ]);
    expect(summarizeSubmission(report)).toBe(
      '3 findings for NeurIPS 2026: 1 wrong, 1 looks wrong, 1 could not be verified.',
    );
    expect(submissionJson(report)).toEqual(fixture());
    expect(parseSubmissionReport({ status: 'failure' })).toBeUndefined();
  });
});

describe('Check Before Submission', () => {
  it('adds the results findings of the project to what acadus-kb found', async () => {
    const { t, fake } = await setup();
    const report = await runSubmissionCheck(t.workspace, {
      venue: 'neurips-2026',
      compile: false,
    });
    const broken = report.findings.find((f) => f.code === 'rule-broken');
    expect(broken).toMatchObject({
      check: 'results',
      label: 'wrong',
      file: 'paper/main.tex',
      line: 3,
      evidence: '% acadus:holds base > ours',
    });
    expect(report.findings).toHaveLength(4);
    expect((await runs(fake))[0]).toContain('--venue=neurips-2026');
  });

  it('gives one finding for the results without a run', async () => {
    const { t } = await setup();
    await writeFile(
      path.join(t.root, 'paper/main.tex'),
      MAIN.replace('The baseline is better.', '\\acadusvalue{ours} and \\acadusvalue{base}.'),
    );
    await t.workspace.get(ProvenanceGraphServiceKey).rebuild();
    const report = await runSubmissionCheck(t.workspace, { compile: false });
    const stale = report.findings.filter((f) => f.code === 'stale-result');
    expect(stale.map((f) => f.message)).toEqual([
      'The paper shows 2 results, and no run of them is recorded: ours, base.',
    ]);
  });

  it('reports numbers typed by hand, and leaves the files alone', async () => {
    const { t } = await setup();
    const text = MAIN.replace(
      'The baseline is better.',
      'Ours reaches 2.00.\n\\begin{tabular}{l}\n0.81 \\\\\n\\end{tabular}',
    );
    const main = path.join(t.root, 'paper/main.tex');
    await writeFile(main, text);
    await writeFile(path.join(t.root, 'results/m.json'), '{"ours": "2.00", "base": 1}');
    await t.workspace.get(ProvenanceGraphServiceKey).rebuild();
    const report = await runSubmissionCheck(t.workspace, { compile: false });
    const typed = report.findings.filter((f) =>
      ['typed-number', 'untracked-numbers'].includes(f.code),
    );
    expect(typed.map((f) => [f.label, f.line, f.message])).toEqual([
      [
        'looks_wrong',
        4,
        '2.00 is typed by hand and equals the value of ours. A new run will not change it.',
      ],
      ['could_not_verify', 5, 'A table has 1 decimal number that matches no tracked value: 0.81.'],
    ]);
    expect(await readFile(main, 'utf8')).toBe(text);
  });

  it('says that the results were not checked without a manifest', async () => {
    const { t } = await setup({ manifest: false });
    const report = await runSubmissionCheck(t.workspace, { compile: false });
    expect(report.findings).toHaveLength(3);
    expect(report.notes).toContain(RESULTS_NOT_CHECKED);
  });

  it('compiles first when there is no PDF, and notes a compile that could not run', async () => {
    const { t } = await setup();
    const compile = vi
      .spyOn(t.workspace.get(LaTeXPdfSyncServiceKey), 'compile')
      .mockResolvedValue({ busy: true });
    const report = await runSubmissionCheck(t.workspace, {});
    expect(compile).toHaveBeenCalledOnce();
    expect(report.notes.join(' ')).toContain('A compile was already running');
    await runSubmissionCheck(t.workspace, { compile: false });
    expect(compile).toHaveBeenCalledOnce();
  });

  it('lists the venues with the guess', async () => {
    const { t } = await setup();
    const venues = await submissionVenues(t.workspace);
    expect(venues.guess).toBe('icml-2027');
    expect(venues.venues.map((v) => [v.id, v.old])).toEqual([
      ['neurips-2026', true],
      ['icml-2027', false],
    ]);
  });

  it('names an acadus-kb without the command, and shows a usage error', async () => {
    const old = await setup({ has: false });
    await expect(runSubmissionCheck(old.t.workspace, { compile: false })).rejects.toThrow(
      'acadus-kb 3.2.0 has no submit-check command',
    );
    const { t } = await setup();
    await expect(
      runSubmissionCheck(t.workspace, { venue: 'nope', compile: false }),
    ).rejects.toThrow("no rules for the venue 'nope'");
  });
});
