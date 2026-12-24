import {
  type AcadusWorkspace,
  FingerprintServiceKey,
  ProvenanceGraphServiceKey,
  serviceKey,
} from '../contracts';
import { projectRelative } from '../latex/paths';
import { TexFilesKey } from '../latex/TexFiles';
import { type AcceptedRule, type CheckedRule, checkRules, type RuleContext } from './checkRules';
import type { RuleValue } from './evaluateRule';
import { RuleStore } from './RuleStore';

/** A checked rule with its place in the project. */
export interface LocatedRule extends CheckedRule {
  /** Relative to the project, with `/`. */
  readonly file: string;
  /** 1-based. */
  readonly line: number;
}

export interface RuleReport {
  readonly rules: readonly LocatedRule[];
  /** Why `.acadus/rules.json` could not be read, if it could not. */
  readonly problem: string | undefined;
}

/** The 1-based line of `offset` in `text`. */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

/**
 * Tests the rules that the manuscript states about its values (`% acadus:holds a < b`), and keeps which rule a
 * person accepted for which sentence. It reads the values from the result files and never calls a model.
 * Kotlin: `engine/rules/TextRuleService.kt`.
 */
export class TextRuleService {
  private readonly store: RuleStore;

  constructor(private readonly workspace: AcadusWorkspace) {
    this.store = new RuleStore(workspace);
  }

  /** The current values of every declared artifact and the accepted rules, for {@link checkRules}. */
  async context(): Promise<RuleContext & { problem: string | undefined }> {
    const values = new Map<string, RuleValue>();
    const fingerprints = this.workspace.get(FingerprintServiceKey);
    for (const producer of this.workspace.get(ProvenanceGraphServiceKey).graph().producers) {
      for (const artifact of producer.artifacts) {
        if (values.has(artifact.id)) continue;
        if (artifact.kind === 'figure') {
          values.set(artifact.id, { kind: 'figure' });
          continue;
        }
        const raw = await fingerprints.extractRawValue(artifact).catch(() => undefined);
        const shown = await fingerprints.extractFormattedValue(artifact).catch(() => undefined);
        values.set(
          artifact.id,
          raw === undefined ? { kind: 'missing' } : { kind: 'value', raw, shown: shown ?? raw },
        );
      }
    }
    const { accepted, problem } = await this.store.read();
    return {
      lookup: (id) => values.get(id) ?? { kind: 'unknown' },
      accepted,
      ids: [...values.keys()],
      problem,
    };
  }

  /** Test every rule of the manuscript as the editor shows it, unsaved text included. */
  async check(): Promise<RuleReport> {
    const texts = await this.texts();
    const context = await this.context();
    const rules: LocatedRule[] = [];
    for (const { file, text } of texts) {
      for (const rule of checkRules(text, context)) {
        rules.push({ ...rule, file, line: lineAt(text, rule.comment.commentStart) });
      }
    }
    return { rules, problem: rules.length === 0 ? undefined : context.problem };
  }

  /**
   * Record that a person accepted rules for their sentences as they are now. `select` picks from the rules that
   * can be accepted: those that can be read and stand above a sentence. Returns the accepted ones.
   */
  async accept(select: (rule: LocatedRule) => boolean): Promise<LocatedRule[]> {
    const { rules } = await this.check();
    const entryOf = (rule: LocatedRule): AcceptedRule | undefined =>
      rule.state !== 'invalid' && rule.canonical !== undefined && rule.fingerprint !== undefined
        ? { rule: rule.canonical, sentence: rule.fingerprint }
        : undefined;
    const chosen = rules.filter((rule) => entryOf(rule) !== undefined && select(rule));
    const entries = (list: readonly LocatedRule[]): AcceptedRule[] =>
      list.map(entryOf).filter((entry) => entry !== undefined);
    await this.store.accept(entries(chosen), entries(rules));
    if (chosen.length > 0) this.workspace.platform.events.emit('rulesChanged');
    return chosen;
  }

  private async texts(): Promise<{ file: string; text: string }[]> {
    const result: { file: string; text: string }[] = [];
    for (const path of await this.workspace.get(TexFilesKey).all()) {
      const text = await this.workspace.platform.documents.readText(path).catch(() => '');
      if (text.includes('acadus:holds')) {
        result.push({ file: projectRelative(this.workspace, path), text });
      }
    }
    return result;
  }
}

export const TextRuleServiceKey = serviceKey<TextRuleService>('acadus.textRules');
