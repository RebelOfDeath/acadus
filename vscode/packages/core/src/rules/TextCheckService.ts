import { AgentRoleResolver } from '../agents/AgentRoleResolver';
import { PromptTemplates, TEXT_CHECK_SYSTEM } from '../agents/PromptTemplates';
import { AcadusConfigKey } from '../config/AcadusConfig';
import { AgentServiceKey } from '../contracts/agents';
import { ToolError } from '../contracts/errors';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import { resolveSettings } from '../contracts/resolveSettings';
import { type AcadusWorkspace, serviceKey } from '../contracts/workspace';
import { projectRelative } from '../latex/paths';
import { TexFilesKey } from '../latex/TexFiles';
import { AgentRole, type AgentResult } from '../model/agents';
import { sha256Hex } from '../node/hash';
import type { RuleContext } from './checkRules';
import { evaluateRule } from './evaluateRule';
import { parseRule } from './parseRule';
import { normalizeSentence } from './sentences';
import {
  batchesOf,
  type CheckParagraph,
  type CheckReplyFinding,
  CHECK_SCHEMA,
  checkMessage,
  findingsOf,
  insertRules,
  paragraphKey,
  paragraphsToCheck,
  type StoredFinding,
} from './textCheck';
import { type TextCheckState, TextCheckStore } from './TextCheckStore';
import { lineAt, TextRuleServiceKey } from './TextRuleService';

/** Model calls that run at the same time. */
const PARALLEL_CALLS = 3;
const CALL_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_TOKENS = 8000;

/** A rule that the model proposes for a sentence, or a claim that is false and that no rule can state. */
export interface TextFinding {
  /** Stays the same while the sentence and the rule do. */
  readonly id: string;
  /** Relative to the project, with `/`. */
  readonly file: string;
  /** The line of the sentence, from 1. */
  readonly line: number;
  /** Without comments and with single spaces. */
  readonly sentence: string;
  /** Empty for a claim that no rule can state. */
  readonly rule: string;
  readonly claim: string;
  /** What the current values say about the rule. `unverified` is the model's word alone, for an empty rule. */
  readonly state: 'holds' | 'broken' | 'cannot_check' | 'unverified';
  /** The values of the rule, as `a is 1, b is 2`. */
  readonly values: string;
}

export interface TextCheckReport {
  readonly findings: readonly TextFinding[];
  /** Paragraphs that use a tracked value. */
  readonly paragraphs: number;
  /** Paragraphs that a model read now. The others did not change since they were read. */
  readonly read: number;
  readonly calls: number;
  /** Findings that were dropped, because their rule cannot be read or tested. */
  readonly unusable: number;
  /** Why some paragraphs could not be read, each reason once. */
  readonly failures: readonly string[];
}

export interface AppliedRules {
  readonly applied: readonly TextFinding[];
  readonly skipped: readonly { readonly finding: TextFinding; readonly reason: string }[];
}

interface Located {
  readonly file: string;
  readonly path: string;
  readonly text: string;
  readonly paragraph: CheckParagraph;
  readonly key: string;
}

const AI_OFF =
  'The AI backend is set to none, so no text is sent to a model. Choose a backend in the settings, or write the rules by hand.';

const same = (a: StoredFinding, b: StoredFinding): boolean =>
  a.sentence === b.sentence && a.rule === b.rule && (a.rule !== '' || a.claim === b.claim);

/**
 * Check text: a model reads the paragraphs that use tracked values, about 15 in a call, and proposes a rule for
 * each claim it finds. A paragraph is read again only when its text or its values changed. The program tests each
 * rule, and a person decides which are written into the manuscript. Kotlin: `engine/rules/TextCheckService.kt`.
 */
export class TextCheckService {
  private readonly store: TextCheckStore;
  /** Checks, decisions and writes happen one after another, so that none works on an old state. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly workspace: AcadusWorkspace) {
    this.store = new TextCheckStore(workspace);
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Read what changed in `file` (project-relative), or in the whole manuscript, and list every open finding. */
  check(
    options: { file?: string } = {},
    operation: Operation = NO_OPERATION,
  ): Promise<TextCheckReport> {
    return this.exclusive(async () => {
      const context = await this.workspace.get(TextRuleServiceKey).context();
      const located = await this.locate(context, options.file);
      let state = await this.store.read();
      const unread = [
        ...new Map(
          located.filter((l) => !Object.hasOwn(state.read, l.key)).map((l) => [l.key, l]),
        ).values(),
      ];
      let calls = 0;
      let read = 0;
      let unusable = 0;
      const failures = new Set<string>();
      if (unread.length > 0) {
        const run = await this.jobRunner();
        const ids = this.valueIds(context);
        const batches = batchesOf(unread);
        let next = 0;
        let done = 0;
        const report = (): void =>
          operation.progress.report({
            message: `Reading ${unread.length} paragraph${unread.length === 1 ? '' : 's'}`,
            detail: `${done} of ${batches.length} calls done`,
          });
        report();
        const worker = async (): Promise<void> => {
          for (;;) {
            const batch = batches[next++];
            if (batch === undefined || operation.token.isCancellationRequested) return;
            const paragraphs = batch.map((l) => l.paragraph);
            calls++;
            const result = await run(checkMessage(paragraphs, ids, context.lookup), operation);
            done++;
            report();
            if (result.status !== 'succeeded') {
              if (!operation.token.isCancellationRequested) {
                failures.add(result.error?.trim() || 'The model call failed.');
              }
              continue;
            }
            const reply = (result.parsed as unknown as { findings: CheckReplyFinding[] }).findings;
            const found = findingsOf(reply, paragraphs, context.lookup);
            unusable += found.unusable;
            read += batch.length;
            const added = batch.map((l, i) => [l.key, found.findings[i] ?? []] as const);
            state = { ...state, read: { ...state.read, ...Object.fromEntries(added) } };
            // Written after each call, so that a cancelled check keeps what it paid for.
            await this.store.write(state);
          }
        };
        await Promise.all(Array.from({ length: PARALLEL_CALLS }, worker));
      }
      if (options.file === undefined) state = await this.prune(state, located);
      return {
        findings: this.open(located, state, context),
        paragraphs: located.length,
        read,
        calls,
        unusable,
        failures: [...failures],
      };
    });
  }

  /** The findings that wait for a decision, from what was read so far. No model call. */
  pending(): Promise<TextFinding[]> {
    return this.exclusive(async () => {
      const context = await this.workspace.get(TextRuleServiceKey).context();
      return this.open(await this.locate(context), await this.store.read(), context);
    });
  }

  /** Write the rules of `findings` above their sentences and record them as accepted. A person has agreed to them. */
  apply(findings: readonly TextFinding[]): Promise<AppliedRules> {
    return this.exclusive(async () => {
      const { documents } = this.workspace.platform;
      const applied: TextFinding[] = [];
      const skipped: { finding: TextFinding; reason: string }[] = [];
      const rules = findings.filter((finding) => {
        if (finding.rule !== '') return true;
        skipped.push({ finding, reason: 'It has no rule to write.' });
        return false;
      });
      for (const file of new Set(rules.map((finding) => finding.file))) {
        const here = rules.filter((finding) => finding.file === file);
        const path = this.workspace.resolve(file);
        const text = await documents.readText(path).catch(() => undefined);
        if (text === undefined) {
          skipped.push(...here.map((finding) => ({ finding, reason: `${file} cannot be read.` })));
          continue;
        }
        const { edits, placed } = insertRules(text, here);
        const written =
          edits.length === 0 ||
          (await documents.applyEdits(
            path,
            edits.map((edit) => ({ ...edit })),
            { label: 'Acadus: add text rules', save: true, expectedText: text },
          ));
        here.forEach((finding, i) => {
          if (written && placed[i]) applied.push(finding);
          else {
            const reason = written
              ? 'The sentence changed since it was read.'
              : 'The file changed while the rules were written.';
            skipped.push({ finding, reason });
          }
        });
      }
      if (applied.length > 0) {
        await this.workspace
          .get(TextRuleServiceKey)
          .accept((rule) =>
            applied.some(
              (finding) =>
                finding.file === rule.file &&
                finding.rule === rule.canonical &&
                rule.comment.sentence !== undefined &&
                normalizeSentence(rule.comment.sentence.text) === finding.sentence,
            ),
          );
      }
      return { applied, skipped };
    });
  }

  /** Record that a person turned `findings` down, so that they are not proposed again. */
  dismiss(findings: readonly TextFinding[]): Promise<void> {
    if (findings.length === 0) return Promise.resolve();
    return this.exclusive(async () => {
      const state = await this.store.read();
      const added = findings
        .map(({ sentence, rule, claim }) => ({ sentence, rule, claim }))
        .filter((finding) => !state.dismissed.some((d) => same(d, finding)));
      await this.store.write({ ...state, dismissed: [...state.dismissed, ...added] });
    });
  }

  private valueIds(context: RuleContext): string[] {
    return (context.ids ?? []).filter((id) => context.lookup(id).kind === 'value');
  }

  private async locate(context: RuleContext, only?: string): Promise<Located[]> {
    const located: Located[] = [];
    const isValue = (id: string): boolean => context.lookup(id).kind === 'value';
    const wanted = only?.replaceAll('\\', '/').replace(/^\.\//, '');
    let known = wanted === undefined;
    for (const path of await this.workspace.get(TexFilesKey).all()) {
      const file = projectRelative(this.workspace, path);
      if (wanted !== undefined && file !== wanted) continue;
      known = true;
      const text = await this.workspace.platform.documents.readText(path).catch(() => '');
      for (const paragraph of paragraphsToCheck(text, isValue)) {
        const key = paragraphKey(paragraph, context.lookup);
        located.push({ file, path, text, paragraph, key });
      }
    }
    if (!known) throw new ToolError(`${only} is not a .tex file of this project.`);
    return located;
  }

  /** What the readings of the current paragraphs found, without what the text already states and what was turned down. */
  private open(
    located: readonly Located[],
    state: TextCheckState,
    context: RuleContext,
  ): TextFinding[] {
    const open = new Map<string, TextFinding>();
    // A rule goes above the first of several equal sentences of a file, and counts as stated for all of them.
    const stated = new Set(
      located.flatMap(({ file, paragraph }) =>
        paragraph.sentences.flatMap((s) =>
          s.rules.map((rule) => [file, normalizeSentence(s.text), rule].join('\n')),
        ),
      ),
    );
    for (const { file, text, paragraph, key } of located) {
      const found = Object.hasOwn(state.read, key) ? (state.read[key] ?? []) : [];
      for (const finding of found) {
        const sentence = paragraph.sentences.find(
          (s) => normalizeSentence(s.text) === finding.sentence,
        );
        if (!sentence || stated.has([file, finding.sentence, finding.rule].join('\n'))) continue;
        if (state.dismissed.some((d) => same(d, finding))) continue;
        const { rule, claim } = finding;
        const id = `t${sha256Hex([file, finding.sentence, rule || claim].join('\n')).slice(0, 8)}`;
        if (open.has(id)) continue;
        const parsed = rule === '' ? undefined : parseRule(rule);
        const values = (parsed?.ids ?? []).map((name) => {
          const value = context.lookup(name);
          return `${name} is ${value.kind === 'value' ? value.raw.trim() : 'missing'}`;
        });
        open.set(id, {
          id,
          file,
          line: lineAt(text, sentence.start),
          sentence: finding.sentence,
          rule,
          claim,
          state: parsed ? evaluateRule(parsed, context.lookup).result : 'unverified',
          values: values.join(', '),
        });
      }
    }
    return [...open.values()];
  }

  /** Forget the readings of paragraphs, and the decisions on sentences, that the manuscript does not have any more. */
  private async prune(state: TextCheckState, located: readonly Located[]): Promise<TextCheckState> {
    const keys = new Set(located.map((l) => l.key));
    const sentences = new Set(
      located.flatMap((l) => l.paragraph.sentences.map((s) => normalizeSentence(s.text))),
    );
    const read = Object.entries(state.read).filter(([key]) => keys.has(key));
    const dismissed = state.dismissed.filter((d) => sentences.has(d.sentence));
    if (
      read.length === Object.keys(state.read).length &&
      dismissed.length === state.dismissed.length
    ) {
      return state;
    }
    const next = { read: Object.fromEntries(read), dismissed };
    await this.store.write(next);
    return next;
  }

  /** A function that sends one message. Throws when the person switched the AI features off. */
  private async jobRunner(): Promise<(prompt: string, op: Operation) => Promise<AgentResult>> {
    const resolver = new AgentRoleResolver(this.workspace);
    if ((await resolver.rewriteBackend()) === 'none') throw new ToolError(AI_OFF);
    const template = await new PromptTemplates(this.workspace.platform.resources).load(
      TEXT_CHECK_SYSTEM,
    );
    const { engineId } = await resolver.resolve(AgentRole.TEXT_CHECK);
    const settings = resolveSettings((key) => this.workspace.platform.settings.get(key));
    const executable =
      engineId === 'claude-cli'
        ? await this.workspace
            .get(AcadusConfigKey)
            .resolveClaudeCliPath(settings.claudeCliExecutable)
        : null;
    return (prompt, op) =>
      this.workspace.get(AgentServiceKey).run(
        {
          role: AgentRole.TEXT_CHECK,
          kind: 'completion',
          prompt,
          systemPrompt: template.text,
          promptTemplate: template.ref,
          output: { type: 'json-schema', schema: CHECK_SCHEMA },
          limits: { timeoutMs: CALL_TIMEOUT_MS, maxOutputTokens: MAX_OUTPUT_TOKENS },
          executable,
        },
        op,
      );
  }
}

export const TextCheckServiceKey = serviceKey<TextCheckService>('acadus.textCheck');
