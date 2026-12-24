import * as path from 'node:path';
import type { AcadusWorkspace, Operation } from '../contracts';
import {
  CancelledError,
  FingerprintServiceKey,
  NO_OPERATION,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '../contracts';
import { ClaimGroundingServiceKey } from '../grounding/ClaimGroundingService';
import { compileSucceeded } from '../latex/CompilationResult';
import { LaTeXPdfSyncServiceKey } from '../latex/LaTeXPdfSyncService';
import { LaTeXProjectServiceKey } from '../latex/LaTeXProjectService';
import { LaTeXValuePropagator } from '../latex/LaTeXValuePropagator';
import { TexFilesKey } from '../latex/TexFiles';
import type { Binding, StaleReason } from '../model/provenance';
import { AcadusProjectDetector } from '../manifest/AcadusProjectDetector';
import { TextRuleServiceKey } from '../rules/TextRuleService';
import { KnowledgeBaseError } from './errors';
import { KnowledgeBaseServiceKey } from './KnowledgeBaseService';
import {
  type SubmissionFinding,
  type SubmissionReport,
  type SubmissionVenues,
  extendSubmission,
  submissionShortName,
} from './SubmissionReport';
import { typedNumbers } from './typedNumbers';

/**
 * What the Check Before Submission command and the `acadus_submission_check` tool share. acadus-kb checks
 * the manuscript and its PDF against a venue's rules. It does not know the project's graph, so this adds the
 * `results` findings: values that differ from their result, stale results the paper shows, and text rules.
 * Kotlin: `SubmissionCheck`.
 */
export const NO_ROOT_DOCUMENT =
  "No LaTeX root document found (a .tex file with \\documentclass, or a '% !TEX root=' comment).";
export const NOT_COMPILED =
  'The manuscript did not compile, so the PDF that was checked may be old.';
export const RESULTS_NOT_CHECKED =
  'The results were not checked, because this folder has no Acadus manifest.';

/** The venues acadus-kb has rules for, with the one whose style the root document loads. */
export async function submissionVenues(
  workspace: AcadusWorkspace,
  operation: Operation = NO_OPERATION,
): Promise<SubmissionVenues> {
  const kb = workspace.get(KnowledgeBaseServiceKey);
  const problem = await kb.submitCheckProblem();
  if (problem !== undefined) throw new KnowledgeBaseError(problem);
  const root = await workspace.get(LaTeXProjectServiceKey).findRootDocument();
  if (root === undefined) throw new KnowledgeBaseError(NO_ROOT_DOCUMENT);
  return kb.submissionVenues(root, operation);
}

export interface SubmissionCheckOptions {
  /** Venue id. Default: guessed by acadus-kb from the style file. */
  venue?: string;
  /** Absolute path of the main `.tex` file. Default: the root document. */
  tex?: string;
  offline?: boolean;
  /** Compile first when the PDF of the root document is missing or out of date. Default `true`. */
  compile?: boolean;
}

/**
 * Runs the check. Rejects with a {@link KnowledgeBaseError} whose message is for the person: acadus-kb
 * missing or without the command, no root document, an unknown venue.
 */
export async function runSubmissionCheck(
  workspace: AcadusWorkspace,
  options: SubmissionCheckOptions = {},
  operation: Operation = NO_OPERATION,
): Promise<SubmissionReport> {
  const kb = workspace.get(KnowledgeBaseServiceKey);
  const problem = await kb.submitCheckProblem();
  if (problem !== undefined) throw new KnowledgeBaseError(problem);
  const root = await workspace.get(LaTeXProjectServiceKey).findRootDocument();
  const tex = options.tex ?? root;
  if (tex === undefined) throw new KnowledgeBaseError(NO_ROOT_DOCUMENT);
  const { fs, documents } = workspace.platform;
  if ((await fs.stat(tex))?.type !== 'file') throw new KnowledgeBaseError(`No such file: ${tex}`);
  // acadus-kb reads the files on disk.
  for (const file of await workspace.get(TexFilesKey).all()) await documents.save(file);

  const notes: string[] = [];
  if (options.compile !== false && root !== undefined && path.resolve(root) === path.resolve(tex)) {
    const sync = workspace.get(LaTeXPdfSyncServiceKey);
    if ((await sync.findPdfPath()) === undefined || !(await sync.isPdfCurrent())) {
      operation.progress.report({ message: 'Compiling the manuscript' });
      const run = await sync.compile(operation);
      if (operation.token.isCancellationRequested) throw new CancelledError();
      if (run.busy) {
        notes.push('A compile was already running, so the PDF that was checked may be old.');
      } else if (!compileSucceeded(run.result)) {
        notes.push(NOT_COMPILED);
      }
    }
  }
  operation.progress.report({ message: "Checking against the venue's rules" });
  const report = await kb.submitCheck(
    tex,
    {
      ...(options.venue !== undefined ? { venue: options.venue } : {}),
      ...(options.offline !== undefined ? { offline: options.offline } : {}),
    },
    operation,
  );
  if (!(await AcadusProjectDetector.hasManifest(fs, workspace.root))) {
    return extendSubmission(report, [], [...notes, RESULTS_NOT_CHECKED]);
  }
  const results = await resultFindings(workspace, report);
  return extendSubmission(report, results.findings, [...notes, ...results.notes]);
}

type Add = (
  code: string,
  label: string,
  message: string,
  file: string,
  line: number | null,
) => Promise<void>;

/**
 * The numbers typed by hand in the manuscript's files. Files that a producer writes, the generated values
 * file and a venue's checklist are left out.
 */
async function typedFindings(
  workspace: AcadusWorkspace,
  report: SubmissionReport,
  add: Add,
): Promise<void> {
  const fingerprints = workspace.get(FingerprintServiceKey);
  const artifacts = workspace
    .get(ProvenanceGraphServiceKey)
    .graph()
    .producers.flatMap((producer) => producer.artifacts);
  const values: { id: string; shown: string }[] = [];
  for (const artifact of artifacts) {
    if (artifact.kind !== 'value') continue;
    const shown = await fingerprints.extractFormattedValue(artifact).catch(() => undefined);
    if (shown !== undefined) values.push({ id: artifact.id, shown });
  }
  if (values.length === 0) return;
  const written = new Set(artifacts.map((a) => path.resolve(workspace.root, a.path)));
  const generated = new LaTeXValuePropagator(workspace).generatedValuesFile();
  if (generated !== undefined) written.add(path.resolve(generated));
  for (const relative of report.files) {
    const file = path.resolve(report.project, relative);
    const inProject = path.resolve(workspace.root, path.relative(report.project, file));
    if (written.has(file) || written.has(inProject)) continue;
    if (/checklist/i.test(path.basename(file))) continue;
    const content = await workspace.platform.documents.readText(file).catch(() => undefined);
    if (content === undefined) continue;
    const found = typedNumbers(content, values);
    for (const typed of found.typed) {
      await add(
        'typed-number',
        'looks_wrong',
        `${typed.number} is typed by hand and equals the value of ${typed.ids.slice(0, NAMED).join(', ')}. A new run will not change it.`,
        file,
        typed.line,
      );
    }
    for (const table of found.tables) {
      const rest = table.count - table.first.length;
      const numbers =
        table.count === 1 ? 'decimal number that matches' : 'decimal numbers that match';
      await add(
        'untracked-numbers',
        'could_not_verify',
        `A table has ${table.count} ${numbers} no tracked value: ${table.first.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}.`,
        file,
        table.line,
      );
    }
  }
}

/** How many artifacts a finding names. */
const NAMED = 8;

/** The label, and what to say of one result and of several. */
const STALE: Record<Exclude<StaleReason, 'NONE'>, [label: string, one: string, many: string]> = {
  INPUT_CHANGED: [
    'looks_wrong',
    'its inputs changed after it was produced',
    'their inputs changed after they were produced',
  ],
  OUTPUT_DRIFTED: [
    'looks_wrong',
    'its output file changed after the run that was recorded',
    'their output files changed after the runs that were recorded',
  ],
  VALUE_MISMATCH: [
    'looks_wrong',
    'the value shown differs from the result',
    'the values shown differ from the results',
  ],
  OUTPUT_MISSING: [
    'could_not_verify',
    'its output file is missing',
    'their output files are missing',
  ],
  NEVER_PRODUCED: ['could_not_verify', 'no run of it is recorded', 'no run of them is recorded'],
  FINGERPRINT_VERSION: [
    'could_not_verify',
    'it was recorded with another fingerprint version',
    'they were recorded with another fingerprint version',
  ],
};

/** The findings the project's graph gives, with files relative to the report's folder. */
async function resultFindings(
  workspace: AcadusWorkspace,
  report: SubmissionReport,
): Promise<{ findings: SubmissionFinding[]; notes: string[] }> {
  const { fs, documents } = workspace.platform;
  const real = (file: string): Promise<string> => fs.realpath(file).catch(() => path.resolve(file));
  const folder = await real(report.project);
  const findings: SubmissionFinding[] = [];
  const read = async (file: string): Promise<string | undefined> =>
    documents.readText(path.resolve(workspace.root, file)).catch(() => undefined);
  const lineAt = async (file: string, offset: number): Promise<number | null> => {
    const text = await read(file);
    if (text === undefined || offset < 0 || offset > text.length) return null;
    return text.slice(0, offset).split('\n').length;
  };
  const add = async (
    code: string,
    label: string,
    message: string,
    file: string,
    line: number | null,
  ): Promise<void> => {
    const relative = path.relative(folder, await real(path.resolve(workspace.root, file)));
    const shown = line === null ? undefined : (await read(file))?.split('\n')[line - 1];
    findings.push({
      check: 'results',
      code,
      label,
      message,
      rule: {
        text: `Acadus has no recorded rule of ${submissionShortName(report)} for this.`,
        url: report.guide,
      },
      file: relative.split(path.sep).join('/'),
      line,
      page: null,
      evidence: shown?.trim().slice(0, 300) || null,
    });
  };

  const differing = new Set<string>();
  for (const problem of await workspace.get(ClaimGroundingServiceKey).verifyValues()) {
    const { artifactId, manuscriptPath, startOffset } = problem.binding;
    differing.add(artifactId);
    await add(
      'value-differs',
      'wrong',
      `The text shows ${problem.actual} for ${artifactId}, and the result is ${problem.expected}.`,
      manuscriptPath,
      await lineAt(manuscriptPath, startOffset),
    );
  }
  const graph = workspace.get(ProvenanceGraphServiceKey);
  // One finding for each reason: a paper whose runs are not recorded would otherwise have one for every value.
  const stale = new Map<Exclude<StaleReason, 'NONE'>, { id: string; binding: Binding }[]>();
  for (const { artifactId, reason } of await workspace.get(StalenessDetectorKey).allStale()) {
    if (reason === 'NONE' || differing.has(artifactId)) continue;
    // A result the paper does not show does not matter to the submission.
    const binding = graph.bindingsForArtifact(artifactId)[0];
    if (binding === undefined) continue;
    stale.set(reason, [...(stale.get(reason) ?? []), { id: artifactId, binding }]);
  }
  for (const [reason, shown] of stale) {
    const [label, one, many] = STALE[reason];
    const first = shown[0] as { id: string; binding: Binding };
    const names = shown.slice(0, NAMED).map((s) => s.id);
    const rest = shown.length - names.length;
    await add(
      'stale-result',
      label,
      shown.length === 1
        ? `The paper shows ${first.id}, and ${one}.`
        : `The paper shows ${shown.length} results, and ${many}: ${names.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}.`,
      first.binding.manuscriptPath,
      await lineAt(first.binding.manuscriptPath, first.binding.startOffset),
    );
  }
  await typedFindings(workspace, report, add);
  const rules = await workspace.get(TextRuleServiceKey).check();
  const RULES = {
    broken: ['rule-broken', 'wrong'],
    cannot_check: ['rule-untested', 'could_not_verify'],
    invalid: ['rule-unreadable', 'could_not_verify'],
    needs_review: ['rule-unreviewed', 'could_not_verify'],
  } as const;
  for (const rule of rules.rules) {
    if (rule.state === 'holds') continue;
    const [code, label] = RULES[rule.state];
    await add(code, label, `${rule.comment.rule.trim()}: ${rule.message}`, rule.file, rule.line);
  }
  return { findings, notes: rules.problem === undefined ? [] : [rules.problem] };
}
