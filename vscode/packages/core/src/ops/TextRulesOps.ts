import type { AcadusWorkspace } from '../contracts/workspace';
import { normalizeSentence } from '../rules/sentences';
import { type LocatedRule, TextRuleServiceKey } from '../rules/TextRuleService';
import { requireAcadusProject, toolError } from './support';

/** Kotlin: `RuleInfo`. */
export interface RuleInfo {
  file: string;
  line: number;
  rule: string;
  state: string;
  message: string;
  warnings: string[];
  sentence: string | null;
}

/** Kotlin: `RuleRef`. */
export interface RuleRef {
  file: string;
  line: number;
}

/** Kotlin: `RuleCheckReport`. */
export interface RuleCheckReport {
  rules: RuleInfo[];
  problem: string | null;
}

/** Kotlin: `AcceptedRules`. */
export interface AcceptedRules {
  accepted: RuleInfo[];
}

/** Kotlin: `RuleCounts`. */
export interface RuleCounts {
  holds: number;
  broken: number;
  cannotCheck: number;
  needsReview: number;
  invalid: number;
}

export function ruleInfo(rule: LocatedRule): RuleInfo {
  return {
    file: rule.file,
    line: rule.line,
    rule: rule.comment.rule.trim(),
    state: rule.state,
    message: rule.message,
    warnings: [...rule.warnings],
    sentence:
      rule.comment.sentence === undefined ? null : normalizeSentence(rule.comment.sentence.text),
  };
}

const at = (ref: RuleRef): string => `${ref.file}:${ref.line}`;

/** The rules that the manuscript states about its values. Kotlin: `TextRulesOps` of `mcp/TextRulesToolset.kt`. */
export class TextRulesOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get service() {
    return this.workspace.get(TextRuleServiceKey);
  }

  async check(): Promise<RuleCheckReport> {
    await requireAcadusProject(this.workspace);
    const { rules, problem } = await this.service.check();
    return { rules: rules.map(ruleInfo), problem: problem ?? null };
  }

  /** The rules `refs` name, or a tool error for the first that is not a rule a person can accept. */
  async toAccept(refs: readonly RuleRef[]): Promise<RuleInfo[]> {
    await requireAcadusProject(this.workspace);
    if (refs.length === 0) toolError('Pass at least one rule.');
    const { rules } = await this.service.check();
    return refs.map((ref) => {
      const rule = rules.find((r) => at(r) === at(ref));
      if (!rule || rule.state === 'invalid' || rule.fingerprint === undefined) {
        return toolError(
          `No rule that can be accepted at ${at(ref)}. acadus_check_rules lists the rules.`,
        );
      }
      return ruleInfo(rule);
    });
  }

  /** The question that a person answers before the rules count as accepted. */
  static acceptQuestion(rules: readonly RuleInfo[]): string {
    const blocks = rules.map((rule) => `${at(rule)}: ${rule.rule}\n  ${rule.sentence ?? ''}`);
    return `An AI agent asks you to accept these rules:\n${blocks.join('\n')}`;
  }

  /** Accept the rules a person was shown. One whose rule or sentence changed meanwhile is left out. */
  async accept(shown: readonly RuleInfo[]): Promise<AcceptedRules> {
    const accepted = await this.service.accept((rule) => {
      const info = ruleInfo(rule);
      return shown.some(
        (s) => at(s) === at(info) && s.rule === info.rule && s.sentence === info.sentence,
      );
    });
    return { accepted: accepted.map(ruleInfo) };
  }

  async counts(): Promise<RuleCounts> {
    const { rules } = await this.service.check();
    const count = (state: string): number => rules.filter((rule) => rule.state === state).length;
    return {
      holds: count('holds'),
      broken: count('broken'),
      cannotCheck: count('cannot_check'),
      needsReview: count('needs_review'),
      invalid: count('invalid'),
    };
  }

  /** The rules that a run may have broken: all but those that hold and those that wait for a review. */
  async problems(): Promise<RuleInfo[]> {
    const { rules } = await this.service.check();
    return rules
      .filter((rule) => rule.state !== 'holds' && rule.state !== 'needs_review')
      .map(ruleInfo);
  }
}
