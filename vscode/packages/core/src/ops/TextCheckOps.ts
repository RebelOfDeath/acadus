import type { Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import { TextCheckServiceKey, type TextFinding } from '../rules/TextCheckService';
import { requireAcadusProject, toolError } from './support';

/** Kotlin: `TextFindingInfo`. */
export type TextFindingInfo = TextFinding;

/** Kotlin: `TextCheckInfo`. */
export interface TextCheckInfo {
  findings: TextFindingInfo[];
  paragraphs: number;
  read: number;
  calls: number;
  unusable: number;
  failures: string[];
}

/** Kotlin: `SkippedRule`. */
export interface SkippedRule {
  id: string;
  reason: string;
}

/** Kotlin: `AppliedRulesInfo`. */
export interface AppliedRulesInfo {
  applied: TextFindingInfo[];
  skipped: SkippedRule[];
  dismissed: number;
}

/** What a call of `acadus_apply_rules` names, looked up before the person is asked. */
export interface ChosenFindings {
  readonly apply: readonly TextFinding[];
  readonly dismiss: readonly TextFinding[];
}

/** Check text for agents. Kotlin: `TextCheckOps` of `mcp/TextCheckOps.kt`. */
export class TextCheckOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get service() {
    return this.workspace.get(TextCheckServiceKey);
  }

  async check(file: string, operation: Operation): Promise<TextCheckInfo> {
    await requireAcadusProject(this.workspace);
    const report = await this.service.check(
      file.trim() === '' ? {} : { file: file.trim() },
      operation,
    );
    return { ...report, findings: [...report.findings], failures: [...report.failures] };
  }

  /** The findings that the ids name, or a tool error for the first id that names none. */
  async toApply(ids: readonly string[], dismissIds: readonly string[]): Promise<ChosenFindings> {
    await requireAcadusProject(this.workspace);
    if (ids.length === 0 && dismissIds.length === 0) toolError('Pass at least one id.');
    const open = await this.service.pending();
    const named = (list: readonly string[]): TextFinding[] =>
      [...new Set(list)].map(
        (id) =>
          open.find((finding) => finding.id === id) ??
          toolError(`No open finding '${id}'. acadus_check_text lists them.`),
      );
    const apply = named(ids);
    const dismiss = named(dismissIds);
    const both = apply.find((finding) => dismiss.includes(finding));
    if (both) toolError(`'${both.id}' is in both lists.`);
    const bare = apply.find((finding) => finding.rule === '');
    if (bare) {
      toolError(`'${bare.id}' has no rule to write. Fix its sentence, or pass it in dismissIds.`);
    }
    return { apply, dismiss };
  }

  static applyQuestion(findings: readonly TextFinding[]): string {
    const blocks = findings.map((finding) => {
      const broken = finding.state === 'broken' ? ` (does not hold now: ${finding.values})` : '';
      return `${finding.file}:${finding.line}: ${finding.rule}${broken}\n  ${finding.sentence}`;
    });
    return `An AI agent asks to write these rules above their sentences:\n${blocks.join('\n')}`;
  }

  async apply(chosen: ChosenFindings): Promise<AppliedRulesInfo> {
    const { applied, skipped } = await this.service.apply(chosen.apply);
    await this.service.dismiss(chosen.dismiss);
    return {
      applied: [...applied],
      skipped: skipped.map(({ finding, reason }) => ({ id: finding.id, reason })),
      dismissed: chosen.dismiss.length,
    };
  }
}
