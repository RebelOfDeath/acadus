import { createInterface } from 'node:readline/promises';
import type { LocalTools } from '../tools';
import { type CommandIo, type CommandResult, UsageError } from './common';

export interface RegenerateOptions {
  /** Artifact ids or producer ids. */
  ids: readonly string[];
  allStale: boolean;
  target: string | undefined;
  params: Readonly<Record<string, string>>;
  applyRewrites: boolean;
  json: boolean;
}

interface ProducerRun {
  producerId: string;
  succeeded: boolean;
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  notRunReason: string | null;
  changedArtifacts: string[];
  unchangedArtifacts: string[];
  stderrTail: string;
  runner: string | null;
}

interface RewriteInfo {
  rewriteId: string;
  artifactId: string;
  file: string;
  line: number | null;
  original: string;
  proposed: string;
}

interface RuleProblem {
  file: string;
  line: number;
  rule: string;
  state: string;
  message: string;
}

interface RegenerationReport {
  runs: ProducerRun[];
  proposedRewrites: RewriteInfo[];
  remainingStale: { artifactId: string; producerId: string | null; reason: string }[];
  ruleProblems: RuleProblem[];
}

interface RewriteDecision {
  rewriteId: string;
  applied: boolean;
  reason: string | null;
}

/** What `acadus regenerate --json` prints. */
export interface RegenerateOutput extends RegenerationReport {
  rewriteDecisions: RewriteDecision[];
}

async function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

function merge(reports: readonly RegenerationReport[]): RegenerationReport {
  const last = reports[reports.length - 1];
  return {
    runs: reports.flatMap((r) => r.runs),
    proposedRewrites: reports.flatMap((r) => r.proposedRewrites),
    remainingStale: last?.remainingStale ?? [],
    ruleProblems: last?.ruleProblems ?? [],
  };
}

/**
 * `acadus regenerate [id...] [--all-stale]`: rerun the producers of the named artifacts (or producers), or
 * of everything stale, record the runs, write the new values into the values file and refresh staleness,
 * as the IDE does. The runner is the one the settings choose: acadus-exp when it is configured, else the
 * built-in local runner.
 *
 * A change of a bound value can come with a proposed rewrite of the sentence around it. They exist only
 * while this process runs, so each one is applied (`--apply-rewrites`), asked about on a terminal, or
 * printed for you to apply by hand.
 */
export async function runRegenerate(
  tools: LocalTools,
  io: CommandIo,
  options: RegenerateOptions,
): Promise<CommandResult> {
  if (!options.allStale && options.ids.length === 0) {
    throw new UsageError('Name an artifact or producer to regenerate, or pass --all-stale.');
  }
  if (options.allStale && options.ids.length > 0) {
    throw new UsageError('Pass artifact ids or --all-stale, not both.');
  }
  const target = options.target === undefined ? {} : { target: options.target };
  const params = Object.keys(options.params).length === 0 ? {} : { params: options.params };

  const reports: RegenerationReport[] = [];
  if (options.allStale) {
    reports.push(await tools.call<RegenerationReport>('acadus_regenerate_all_stale', target));
  } else {
    const known = await tools.call<{ producers: { id: string }[] }>('acadus_list_producers');
    const producerIds = new Set(known.producers.map((p) => p.id));
    const seen = new Set<string>();
    for (const id of options.ids) {
      const ref = producerIds.has(id) ? { producerId: id } : { artifactId: id };
      const resolved = ref.producerId ?? id;
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      reports.push(
        await tools.call<RegenerationReport>('acadus_regenerate', { ...ref, ...target, ...params }),
      );
    }
  }
  const report = merge(reports);

  const decisions: RewriteDecision[] = [];
  const unapplied: RewriteInfo[] = [];
  for (const rewrite of report.proposedRewrites) {
    let apply = options.applyRewrites;
    if (!apply && io.interactive && !options.json) {
      io.err(`${rewrite.file}${rewrite.line === null ? '' : `:${rewrite.line}`}`);
      io.err(`  - ${rewrite.original}`);
      io.err(`  + ${rewrite.proposed}`);
      apply = await askYesNo('Apply this rewrite? [y/N] ');
    }
    if (apply) {
      decisions.push(
        await tools.call<RewriteDecision>('acadus_apply_rewrite', { rewriteId: rewrite.rewriteId }),
      );
    } else {
      unapplied.push(rewrite);
    }
  }

  const failed = report.runs.filter((run) => !run.succeeded);
  if (options.json) {
    const output: RegenerateOutput = { ...report, rewriteDecisions: decisions };
    io.out(JSON.stringify(output, null, 2));
    return { code: failed.length > 0 ? 1 : 0 };
  }

  for (const run of report.runs) {
    if (run.succeeded) {
      const changed = run.changedArtifacts.length;
      io.out(
        `ok      ${run.producerId}${run.runner ? ` (${run.runner})` : ''}: ${changed} artifact(s) changed, ${run.unchangedArtifacts.length} unchanged`,
      );
    } else if (run.notRunReason !== null) {
      io.out(`skipped ${run.producerId}: ${run.notRunReason}`);
    } else {
      const why = run.timedOut
        ? 'timed out'
        : run.cancelled
          ? 'cancelled'
          : `exit code ${run.exitCode ?? '?'}`;
      io.out(`failed  ${run.producerId}: ${why}`);
      if (run.stderrTail.trim() !== '') {
        for (const line of run.stderrTail.trim().split('\n').slice(-10))
          io.out(`          ${line}`);
      }
    }
  }
  for (const decision of decisions) {
    io.out(
      decision.applied
        ? `rewrote ${decision.rewriteId}`
        : `kept    ${decision.rewriteId}: ${decision.reason ?? 'not applied'}`,
    );
  }
  if (unapplied.length > 0) {
    io.out('');
    io.out(
      `${unapplied.length} proposed rewrite(s) were not applied. They are lost when this command ends. Apply them by hand, or pass --apply-rewrites next time to apply each one as it is proposed.`,
    );
    for (const rewrite of unapplied) {
      io.out(
        `  ${rewrite.file}${rewrite.line === null ? '' : `:${rewrite.line}`} (${rewrite.artifactId})`,
      );
      io.out(`    - ${rewrite.original}`);
      io.out(`    + ${rewrite.proposed}`);
    }
  }
  if (report.ruleProblems.length > 0) {
    io.out('');
    io.out(`${report.ruleProblems.length} claim(s) in the text do not hold or cannot be tested:`);
    for (const rule of report.ruleProblems) {
      io.out(`  ${rule.file}:${rule.line}: ${rule.message}`);
    }
  }
  io.out('');
  io.out(
    report.remainingStale.length === 0
      ? 'Nothing stale.'
      : `Still stale: ${report.remainingStale.map((s) => s.artifactId).join(', ')}`,
  );
  return { code: failed.length > 0 ? 1 : 0 };
}
