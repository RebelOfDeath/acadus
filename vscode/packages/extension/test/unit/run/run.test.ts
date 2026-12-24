import { describe, expect, it } from 'vitest';
import {
  type PropagationResult,
  type ProposedRewrite,
  type ServiceRegistration,
  registerConfigServices,
  TextRuleServiceKey,
  WordingServiceKey,
} from '@acadus/core';
import { createTestWorkspace, RecordingLogger } from '@acadus/core/testing';
import { Notifications } from '../../../src/notifications';
import { bindingIdOnLine } from '../../../src/run/caretBinding';
import { reviewResults } from '../../../src/run/rewriteFlow';

describe('bindingIdOnLine', () => {
  it('finds the id of a figure comment and of a value macro', () => {
    expect(bindingIdOnLine('% acadus:figure id=fig_loss')).toBe('fig_loss');
    expect(bindingIdOnLine('  %acadus:figure   id=a1')).toBe('a1');
    expect(bindingIdOnLine('Accuracy is \\acadusvalue{accuracy} on test.')).toBe('accuracy');
    expect(bindingIdOnLine('\\acadusvalue {x}')).toBe('x');
  });

  it('prefers the figure comment and returns undefined for other lines', () => {
    expect(bindingIdOnLine('% acadus:figure id=a \\acadusvalue{b}')).toBe('a');
    expect(bindingIdOnLine('plain text')).toBeUndefined();
    expect(bindingIdOnLine('\\acadusvalue{}')).toBeUndefined();
    expect(bindingIdOnLine('\\acadusvalue{not valid}')).toBeUndefined();
    expect(bindingIdOnLine('')).toBeUndefined();
  });
});

const SENTENCE = 'Accuracy is 90%.';

function rewrite(partial: Partial<ProposedRewrite> = {}): ProposedRewrite {
  return {
    binding: {} as never,
    originalSentence: SENTENCE,
    proposedSentence: 'Accuracy is 93%.',
    manuscriptPath: 'paper/main.tex',
    sentenceStartOffset: 0,
    sentenceEndOffset: SENTENCE.length,
    ...partial,
  };
}

function ok(
  rewrites: ProposedRewrite[],
  extra: Partial<PropagationResult> = {},
): PropagationResult {
  return {
    producerId: 'train',
    executed: { exitCode: 0, stdout: '', stderr: '', durationMs: 1 },
    updatedArtifacts: [{ artifactId: 'accuracy', oldHash: 'a', newHash: 'b', changed: true }],
    proposedRewrites: rewrites,
    rewriteAttempts: rewrites.length,
    ...extra,
  };
}

function setup(text = `${SENTENCE}\n`, registrations: ServiceRegistration[] = []) {
  const { workspace, platform } = createTestWorkspace({
    root: '/p',
    files: { '/p/paper/main.tex': text },
    registrations,
  });
  const notifyPrompts = platform.prompts;
  const notifications = new Notifications({
    prompts: notifyPrompts,
    log: new RecordingLogger(),
    runCommand: () => Promise.resolve(undefined),
    openFile: () => Promise.resolve(),
  });
  return { workspace, platform, notifications };
}

const options = { timeoutSeconds: 300 };

describe('reviewResults', () => {
  it('asks to approve each rewrite, applies an approved one as an edit and marks the onboarding step', async () => {
    const { workspace, platform, notifications } = setup();
    platform.prompts.willApproveDiff(true).lenient();
    const summary = await reviewResults(workspace, notifications, [ok([rewrite()])], options);
    expect(summary).toEqual({ failures: 0, approved: 1, skipped: 0 });
    expect(await platform.fs.readText('/p/paper/main.tex')).toBe('Accuracy is 93%.\n');
    expect(platform.state.get('acadus.onboarding.approved')).toBe(true);
    const diff = platform.prompts.callsOf('approveDiff')[0]?.args as {
      title: string;
      original: string;
      proposed: string;
    };
    expect(diff.title).toBe('Review rewrite in paper/main.tex');
    expect([diff.original, diff.proposed]).toEqual([SENTENCE, 'Accuracy is 93%.']);
  });

  it('leaves the manuscript alone when the rewrite is rejected', async () => {
    const { workspace, platform, notifications } = setup();
    platform.prompts.willApproveDiff(false).lenient();
    const summary = await reviewResults(workspace, notifications, [ok([rewrite()])], options);
    expect(summary).toEqual({ failures: 0, approved: 0, skipped: 1 });
    expect(await platform.fs.readText('/p/paper/main.tex')).toBe(`${SENTENCE}\n`);
    expect(platform.state.get('acadus.onboarding.approved')).toBe(false);
  });

  it('marks the onboarding step only for an applied rewrite, not for a rejected or skipped one', async () => {
    const rejected = setup();
    rejected.platform.prompts.willApproveDiff(false).lenient();
    await reviewResults(rejected.workspace, rejected.notifications, [ok([rewrite()])], options);
    expect(rejected.platform.state.get('acadus.onboarding.approved')).toBe(false);

    const skipped = setup('Accuracy is 88%.\n');
    skipped.platform.prompts.willApproveDiff(true).lenient();
    await reviewResults(skipped.workspace, skipped.notifications, [ok([rewrite()])], options);
    expect(skipped.platform.state.get('acadus.onboarding.approved')).toBe(false);

    const applied = setup();
    applied.platform.prompts.willApproveDiff(true).lenient();
    await reviewResults(applied.workspace, applied.notifications, [ok([rewrite()])], options);
    expect(applied.platform.state.get('acadus.onboarding.approved')).toBe(true);
  });

  it('does not show a rewrite whose text did not change', async () => {
    const { workspace, platform, notifications } = setup();
    platform.prompts.lenient();
    const same = rewrite({ proposedSentence: SENTENCE });
    await reviewResults(workspace, notifications, [ok([same])], options);
    expect(platform.prompts.callsOf('approveDiff')).toEqual([]);
  });

  it('reports an approved rewrite that no longer fits as skipped, with the reason', async () => {
    const { workspace, platform, notifications } = setup('Accuracy is 88%.\n');
    platform.prompts.willApproveDiff(true).lenient();
    const summary = await reviewResults(workspace, notifications, [ok([rewrite()])], options);
    expect(summary.skipped).toBe(1);
    expect(await platform.fs.readText('/p/paper/main.tex')).toBe('Accuracy is 88%.\n');
    const notices = platform.prompts
      .callsOf('notify')
      .map((c) => (c.args as { message: string }).message);
    expect(notices).toContain('Rewrite skipped: sentence changed since rewrite was proposed');
  });

  it('notifies each failed producer, skips its rewrites and sums up the successes', async () => {
    const { workspace, platform, notifications } = setup();
    platform.prompts.lenient();
    const failed = ok([rewrite()], {
      producerId: 'bad',
      executed: { exitCode: 3, stdout: '', stderr: 'x', durationMs: 1 },
    });
    const summary = await reviewResults(workspace, notifications, [failed, ok([])], options);
    expect(summary).toEqual({ failures: 1, approved: 0, skipped: 0 });
    expect(platform.prompts.callsOf('approveDiff')).toEqual([]);
    const messages = platform.prompts
      .callsOf('notify')
      .map((c) => (c.args as { message: string }).message);
    expect(messages).toContain('bad failed (exit 3)');
    expect(messages).toContain('Regenerated 1 producer, 1 artifact updated');
  });

  it('shows no summary when nothing succeeded', async () => {
    const { workspace, platform, notifications } = setup();
    platform.prompts.lenient();
    const failed = ok([], { executed: { exitCode: 1, stdout: '', stderr: '', durationMs: 1 } });
    await reviewResults(workspace, notifications, [failed], options);
    const messages = platform.prompts
      .callsOf('notify')
      .map((c) => (c.args as { message: string }).message);
    expect(messages.some((m) => m.startsWith('Regenerated'))).toBe(false);
  });

  it('handles several rewrites in order, each decided on its own', async () => {
    const text = `${SENTENCE} Other 1.\n`;
    const { workspace, platform, notifications } = setup(text);
    const second = rewrite({
      originalSentence: 'Other 1.',
      proposedSentence: 'Other 2.',
      sentenceStartOffset: SENTENCE.length + 1,
      sentenceEndOffset: SENTENCE.length + 1 + 'Other 1.'.length,
    });
    platform.prompts.willApproveDiff(false).willApproveDiff(true).lenient();
    const summary = await reviewResults(
      workspace,
      notifications,
      [ok([rewrite(), second])],
      options,
    );
    expect(summary).toEqual({ failures: 0, approved: 1, skipped: 1 });
    expect(await platform.fs.readText('/p/paper/main.tex')).toBe(`${SENTENCE} Other 2.\n`);
  });

  it('names the claims that the new values contradict, once, after a run that succeeded', async () => {
    const rule = (line: number, state: string) => ({
      file: 'paper/main.tex',
      line,
      state,
      message: '',
      warnings: [],
      comment: { rule: 'a > b', sentence: undefined },
    });
    const report = { rules: [rule(3, 'broken'), rule(5, 'holds')] };
    const { workspace, platform, notifications } = setup(undefined, [
      (registry) => {
        registry.register(
          TextRuleServiceKey,
          () => ({ check: () => Promise.resolve(report) }) as never,
        );
      },
    ]);
    platform.prompts.lenient();
    await reviewResults(workspace, notifications, [ok([])], options);
    const notices = platform.prompts
      .callsOf('notify')
      .map((c) => c.args as { message: string; detail?: string });
    expect(notices.filter((n) => n.message.includes('claim'))).toEqual([
      expect.objectContaining({
        message: '1 claim in the text no longer holds',
        detail: 'paper/main.tex:3  a > b',
      }),
    ]);
  });

  it('with the setting suggest, reviews new wording and accepts the rules of an approved one', async () => {
    const original = '% acadus:holds a > b\nA wins.';
    const proposed = '% acadus:holds a < b\nB wins.';
    let fixed = false;
    const accepted: string[] = [];
    const { workspace, platform, notifications } = setup(`${original}\n`, [
      (registry) => {
        registry.register(
          TextRuleServiceKey,
          () =>
            ({
              check: () => Promise.resolve({ rules: fixed ? [] : [{ state: 'broken' }] }),
            }) as never,
        );
        registry.register(
          WordingServiceKey,
          () =>
            ({
              suggest: () =>
                Promise.resolve({
                  calls: 1,
                  failures: [],
                  rewrites: [
                    rewrite({
                      originalSentence: original,
                      proposedSentence: proposed,
                      sentenceEndOffset: original.length,
                    }),
                  ],
                }),
              acceptRulesOf: (r: ProposedRewrite) => {
                accepted.push(r.proposedSentence);
                fixed = true;
                return Promise.resolve();
              },
            }) as never,
        );
        registerConfigServices(registry);
      },
    ]);
    platform.settings.setRaw('acadus.rules.onBroken', 'suggest', 'user');
    platform.prompts.willApproveDiff(true).lenient();
    await reviewResults(workspace, notifications, [ok([])], options);
    expect(await platform.fs.readText('/p/paper/main.tex')).toBe(`${proposed}\n`);
    expect(accepted).toEqual([proposed]);
    const notices = platform.prompts.callsOf('notify').map((c) => JSON.stringify(c.args));
    expect(notices.filter((n) => n.includes('no longer hold'))).toEqual([]);
  });
});
