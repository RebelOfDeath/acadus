import type { LocalTools } from '../tools';
import type { CommandIo, CommandResult } from './common';

/** The parts of the `acadus_submission_check` result the command prints. */
export interface SubmissionCheckOutput {
  venue: { name: string; read: string };
  warnings: string[];
  findings: {
    label: string;
    message: string;
    rule: { text: string; url: string };
    file: string | null;
    line: number | null;
    page: number | null;
    evidence: string | null;
  }[];
  notes: string[];
  not_checked: string[];
  summary: { wrong: number; looks_wrong: number; could_not_verify: number };
}

export interface SubmitCheckOptions {
  /** Project-relative path of the main `.tex` file; the root document when undefined. */
  texFile: string | undefined;
  venue: string | undefined;
  offline: boolean;
  compile: boolean;
  json: boolean;
}

export function printSubmissionCheck(io: CommandIo, report: SubmissionCheckOutput): void {
  io.out(`${report.venue.name} (rules read ${report.venue.read})`);
  for (const warning of report.warnings) io.out(`warning: ${warning}`);
  for (const f of report.findings) {
    const at =
      f.file !== null
        ? `${f.file}${f.line === null ? '' : `:${f.line}`}: `
        : f.page === null
          ? ''
          : `page ${f.page}: `;
    io.out(`${f.label.padEnd(17)}${at}${f.message}`);
    if (f.evidence !== null) io.out(`${' '.repeat(17)}${f.evidence}`);
    io.out(`${' '.repeat(17)}rule: ${f.rule.text} ${f.rule.url}`);
  }
  for (const note of report.notes) io.out(`note: ${note}`);
  const s = report.summary;
  const n = report.findings.length;
  io.out(
    `${n} finding${n === 1 ? '' : 's'}: ${s.wrong} wrong, ${s.looks_wrong} looks wrong, ${s.could_not_verify} could not be verified`,
  );
  io.out(`not checked: ${report.not_checked.join('; ')}`);
}

/** `acadus submit-check`: exit 0 without findings, 1 with findings or when the check could not run. */
export async function runSubmitCheck(
  tools: LocalTools,
  io: CommandIo,
  options: SubmitCheckOptions,
): Promise<CommandResult> {
  const report = await tools.call<SubmissionCheckOutput>('acadus_submission_check', {
    ...(options.venue === undefined ? {} : { venue: options.venue }),
    ...(options.texFile === undefined ? {} : { texFile: options.texFile }),
    offline: options.offline,
    compile: options.compile,
  });
  if (options.json) io.out(JSON.stringify(report));
  else printSubmissionCheck(io, report);
  return { code: report.findings.length === 0 ? 0 : 1 };
}
