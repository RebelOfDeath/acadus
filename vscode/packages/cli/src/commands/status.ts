import type { LocalTools } from '../tools';
import type { CommandIo, CommandResult } from './common';

/** The parts of the `acadus_status` result the command reads. */
interface AcadusStatus {
  acadusEnabled: boolean;
  projectDir: string;
  manuscriptRoot: string;
  paperTemplate: string;
  producerCount: number;
  artifactCount: number;
  bindingCount: number;
  staleArtifacts: { artifactId: string; producerId: string | null; reason: string }[];
  problems: string[];
  pdfCurrent: boolean | null;
  nextSteps: string[];
}

export interface TextRule {
  file: string;
  line: number;
  rule: string;
  state: string;
  message: string;
  warnings: string[];
  sentence: string | null;
}

interface BindingsReport {
  unboundArtifacts: { artifactId: string; path: string }[];
  unknownIds: { artifactId: string; file: string; line: number | null }[];
}

export interface ValueMismatch {
  artifactId: string;
  file: string;
  line: number | null;
  expected: string;
  actual: string;
}

export interface StatusOptions {
  json: boolean;
  /** Exit with 1 when anything is stale, a problem is reported, or a text rule is not known to hold. */
  check: boolean;
  reindex: boolean;
}

/** What `acadus status --json` prints. */
export interface StatusReport {
  projectDir: string;
  initialized: boolean;
  manuscriptRoot: string;
  paperTemplate: string;
  producers: number;
  artifacts: number;
  bindings: number;
  stale: { artifactId: string; producerId: string | null; reason: string }[];
  unbound: { artifactId: string; path: string }[];
  unknownBindings: { artifactId: string; file: string; line: number | null }[];
  valueMismatches: ValueMismatch[];
  /** Every rule the text states about its values, with its state. */
  rules: TextRule[];
  problems: string[];
  pdfCurrent: boolean | null;
  nextSteps: string[];
}

/** The numbers and lists of `acadus status`, from the same tools the IDE's MCP server offers. */
export async function collectStatus(tools: LocalTools, reindex: boolean): Promise<StatusReport> {
  const status = await tools.call<AcadusStatus>('acadus_status', { reindex });
  if (!status.acadusEnabled) {
    return {
      projectDir: status.projectDir,
      initialized: false,
      manuscriptRoot: status.manuscriptRoot,
      paperTemplate: status.paperTemplate,
      producers: 0,
      artifacts: 0,
      bindings: 0,
      stale: [],
      unbound: [],
      unknownBindings: [],
      valueMismatches: [],
      rules: [],
      problems: [],
      pdfCurrent: null,
      nextSteps: ['Run `acadus init` to set up this folder.'],
    };
  }
  const bindings = await tools.call<BindingsReport>('acadus_list_bindings');
  const mismatches = await tools.call<{ mismatches: ValueMismatch[] }>('acadus_verify_values');
  const { rules, problem } = await tools.call<{ rules: TextRule[]; problem: string | null }>(
    'acadus_check_rules',
  );
  const nextSteps: string[] = [];
  if (status.producerCount === 0) {
    nextSteps.push('List the scripts that write your results in .acadus/manifest.yaml.');
  }
  if (status.staleArtifacts.length > 0) {
    nextSteps.push('Run `acadus regenerate --all-stale` to rerun the producers of stale results.');
  }
  if (bindings.unboundArtifacts.length > 0) {
    nextSteps.push(
      'Use \\acadusvalue{<id>} in the manuscript, or bind a figure, for results that nothing uses.',
    );
  }
  if (bindings.unknownIds.length > 0) {
    nextSteps.push('Declare the unknown ids in .acadus/manifest.yaml or remove their bindings.');
  }
  if (rules.some((rule) => rule.state === 'broken')) {
    nextSteps.push('Change the sentences whose claims do not hold, or their rules.');
  }
  if (rules.some((rule) => rule.state === 'needs_review')) {
    nextSteps.push(
      'Accept the rules to review in the editor (Acadus: Review Text Rules) once they say what their sentences claim.',
    );
  }
  if (status.pdfCurrent === false) {
    nextSteps.push('Compile the manuscript (for example latexmk in the manuscript folder).');
  }
  return {
    projectDir: status.projectDir,
    initialized: true,
    manuscriptRoot: status.manuscriptRoot,
    paperTemplate: status.paperTemplate,
    producers: status.producerCount,
    artifacts: status.artifactCount,
    bindings: status.bindingCount,
    stale: status.staleArtifacts,
    unbound: bindings.unboundArtifacts,
    unknownBindings: bindings.unknownIds.map((b) => ({
      artifactId: b.artifactId,
      file: b.file,
      line: b.line,
    })),
    valueMismatches: mismatches.mismatches,
    rules,
    problems: problem === null ? status.problems : [...status.problems, problem],
    pdfCurrent: status.pdfCurrent,
    nextSteps,
  };
}

const STATE_LABELS: Readonly<Record<string, string>> = {
  broken: 'broken',
  cannot_check: 'cannot check',
  needs_review: 'needs review',
  invalid: 'invalid',
};

export function printStatus(io: CommandIo, report: StatusReport): void {
  if (!report.initialized) {
    io.out(`${report.projectDir} is not an Acadus project (no .acadus/ folder).`);
    io.out('Run `acadus init` to set it up.');
    return;
  }
  io.out(`Project   ${report.projectDir}`);
  io.out(`Paper     ${report.manuscriptRoot} (template ${report.paperTemplate})`);
  io.out(
    `Tracked   ${report.producers} producer(s), ${report.artifacts} artifact(s), ${report.bindings} binding(s)`,
  );
  if (report.pdfCurrent !== null) {
    io.out(
      `PDF       ${report.pdfCurrent ? 'matches the manuscript' : 'older than the manuscript'}`,
    );
  }
  io.out('');
  if (report.stale.length === 0) io.out('Stale     none');
  else {
    io.out(`Stale     ${report.stale.length}`);
    for (const item of report.stale) {
      const from = item.producerId === null ? '' : ` (producer ${item.producerId})`;
      io.out(`  ${item.artifactId}${from}: ${item.reason}`);
    }
  }
  if (report.unbound.length > 0) {
    io.out(`Unbound   ${report.unbound.length} artifact(s) that nothing in the manuscript uses`);
    for (const item of report.unbound) io.out(`  ${item.artifactId} (${item.path})`);
  }
  if (report.unknownBindings.length > 0) {
    io.out(`Unknown   ${report.unknownBindings.length} binding(s) with an id the manifest lacks`);
    for (const item of report.unknownBindings) {
      io.out(`  ${item.artifactId} at ${item.file}${item.line === null ? '' : `:${item.line}`}`);
    }
  }
  if (report.valueMismatches.length > 0) {
    io.out(
      `Values    ${report.valueMismatches.length} binding(s) whose text differs from the result`,
    );
    for (const item of report.valueMismatches) {
      io.out(
        `  ${item.artifactId} at ${item.file}${item.line === null ? '' : `:${item.line}`}: text has ${item.actual}, result is ${item.expected}`,
      );
    }
  }
  if (report.rules.length > 0) {
    const open = report.rules.filter((rule) => rule.state !== 'holds');
    io.out(`Claims    ${report.rules.length} rule(s), ${report.rules.length - open.length} hold`);
    for (const rule of open) {
      io.out(`  ${rule.file}:${rule.line} ${STATE_LABELS[rule.state] ?? rule.state}: ${rule.rule}`);
      io.out(`    ${rule.message}`);
    }
  }
  if (report.problems.length > 0) {
    io.out(`Problems  ${report.problems.length}`);
    for (const problem of report.problems) io.out(`  ${problem}`);
  }
  if (report.nextSteps.length > 0) {
    io.out('');
    io.out('Next');
    for (const step of report.nextSteps) io.out(`  ${step}`);
  }
}

/**
 * `acadus status`: provenance summary, stale artifacts with the reason, artifacts nothing binds, bindings the
 * manifest does not know, and manifest problems.
 */
export async function runStatus(
  tools: LocalTools,
  io: CommandIo,
  options: StatusOptions,
): Promise<CommandResult> {
  const report = await collectStatus(tools, options.reindex);
  if (options.json) io.out(JSON.stringify(report, null, 2));
  else printStatus(io, report);
  const attention =
    report.stale.length + report.problems.length + report.unknownBindings.length > 0 ||
    report.valueMismatches.length > 0 ||
    report.rules.some((rule) => rule.state !== 'holds');
  return { code: options.check && attention ? 1 : 0 };
}
