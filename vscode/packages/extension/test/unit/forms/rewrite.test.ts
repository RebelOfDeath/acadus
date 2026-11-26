import { describe, expect, it } from 'vitest';
import type { ExecutionResult, ProposedRewrite, PropagationResult } from '@acadus/core';
import { InMemoryDocuments, InMemoryFileSystem, ScriptedPrompts } from '@acadus/core/testing';
import {
  runRewriteApprovalFlow,
  runSuccessText,
  tryApplyRewrite,
} from '../../../src/forms/rewriteApproval';

const ROOT = '/proj';
const resolve = (rel: string): string => `${ROOT}/${rel}`;

const TEXT = 'Intro.\nWe reach an accuracy of 94 percent on the split.\nEnd.\n';
const ORIGINAL = 'We reach an accuracy of 94 percent on the split.';
const START = TEXT.indexOf(ORIGINAL);

function rewrite(overrides: Partial<ProposedRewrite> = {}): ProposedRewrite {
  return {
    binding: {
      artifactId: 'acc',
      manuscriptPath: 'main.tex',
      startOffset: 0,
      endOffset: 0,
      kind: 'value',
    },
    originalSentence: ORIGINAL,
    proposedSentence: 'We reach an accuracy of 96 percent on the split.',
    manuscriptPath: 'main.tex',
    sentenceStartOffset: START,
    sentenceEndOffset: START + ORIGINAL.length,
    ...overrides,
  };
}

async function setup(content: string | null = TEXT) {
  const fs = new InMemoryFileSystem(content === null ? {} : { [`${ROOT}/main.tex`]: content });
  const documents = new InMemoryDocuments(fs);
  return { fs, documents, deps: { documents, resolve } };
}

describe('tryApplyRewrite (RWR-19)', () => {
  it('replaces exactly the passage at the stored offsets and saves', async () => {
    const { fs, deps } = await setup();
    expect(await tryApplyRewrite(deps, rewrite())).toBeUndefined();
    expect(await fs.readText(`${ROOT}/main.tex`)).toBe(
      'Intro.\nWe reach an accuracy of 96 percent on the split.\nEnd.\n',
    );
  });

  it('writes a replacement the caller edited instead of the proposed text', async () => {
    const { fs, deps } = await setup();
    await tryApplyRewrite(deps, rewrite(), 'Edited by hand.');
    expect(await fs.readText(`${ROOT}/main.tex`)).toContain('Intro.\nEdited by hand.\nEnd.');
  });

  it('skips with the plugin reasons when the text moved or changed', async () => {
    const { documents, deps } = await setup();
    expect(await tryApplyRewrite(deps, rewrite({ sentenceEndOffset: TEXT.length + 10 }))).toBe(
      'document changed since rewrite was proposed',
    );
    await documents.replaceText(
      `${ROOT}/main.tex`,
      'Intro.\nWe edited this sentence by hand, and it is now clearly longer than the old one.\nEnd.\n',
    );
    expect(await tryApplyRewrite(deps, rewrite())).toBe(
      'sentence changed since rewrite was proposed',
    );
  });

  it('refuses a second rewrite at stale offsets after the first changed the text length', async () => {
    const { fs, deps } = await setup();
    expect(
      await tryApplyRewrite(
        deps,
        rewrite({ proposedSentence: `${ORIGINAL} And a much longer tail.` }),
      ),
    ).toBeUndefined();
    const second = rewrite({
      originalSentence: 'End.',
      proposedSentence: 'Finish.',
      sentenceStartOffset: TEXT.indexOf('End.'),
      sentenceEndOffset: TEXT.indexOf('End.') + 4,
    });
    expect(await tryApplyRewrite(deps, second)).toBe('sentence changed since rewrite was proposed');
    expect(await fs.readText(`${ROOT}/main.tex`)).toContain('End.');
  });

  it('finds the passage by exact text when there are no offsets, and reports when it is gone', async () => {
    const { fs, deps } = await setup();
    const noOffsets = rewrite({ sentenceStartOffset: -1, sentenceEndOffset: -1 });
    expect(await tryApplyRewrite(deps, noOffsets)).toBeUndefined();
    expect(await fs.readText(`${ROOT}/main.tex`)).toContain('accuracy of 96 percent');
    expect(await tryApplyRewrite(deps, noOffsets)).toBe('sentence not found in document');
  });

  it('replaces only the first occurrence when offsets are missing', async () => {
    const { fs, deps } = await setup('A.\nA.\n');
    const r = rewrite({
      originalSentence: 'A.',
      proposedSentence: 'B.',
      sentenceStartOffset: -1,
      sentenceEndOffset: -1,
    });
    await tryApplyRewrite(deps, r);
    expect(await fs.readText(`${ROOT}/main.tex`)).toBe('B.\nA.\n');
  });

  it('reports a missing file, a binary file and a missing project folder', async () => {
    const { deps, fs } = await setup(null);
    expect(await tryApplyRewrite(deps, rewrite())).toBe('main.tex not found');
    fs.setFile(`${ROOT}/main.tex`, 'ab\u0000cd');
    expect(await tryApplyRewrite(deps, rewrite())).toBe('main.tex is not a text file');
    expect(await tryApplyRewrite({ ...deps, resolve: () => undefined }, rewrite())).toBe(
      'project directory not found',
    );
  });

  it('keeps CRLF line endings of the file while the offsets refer to the normalised text', async () => {
    const crlf = TEXT.replaceAll('\n', '\r\n');
    const { fs, deps } = await setup(crlf);
    expect(await tryApplyRewrite(deps, rewrite())).toBeUndefined();
    expect(await fs.readText(`${ROOT}/main.tex`)).toBe(
      'Intro.\r\nWe reach an accuracy of 96 percent on the split.\r\nEnd.\r\n',
    );
  });

  it('handles unicode passages by UTF-16 offsets', async () => {
    const text = '日本語 😀 We reach 94.\n';
    const original = 'We reach 94.';
    const start = text.indexOf(original);
    const { fs, deps } = await setup(text);
    const r = rewrite({
      originalSentence: original,
      proposedSentence: 'We reach 96.',
      sentenceStartOffset: start,
      sentenceEndOffset: start + original.length,
    });
    expect(await tryApplyRewrite(deps, r)).toBeUndefined();
    expect(await fs.readText(`${ROOT}/main.tex`)).toBe('日本語 😀 We reach 96.\n');
  });

  it('applies to the text of an open editor with unsaved changes', async () => {
    const { documents, deps } = await setup();
    await documents.open(`${ROOT}/main.tex`);
    documents.typeInto(`${ROOT}/main.tex`, `Added line.\n${TEXT}`);
    // The stored offsets are for the text before the edit, so the check refuses.
    expect(await tryApplyRewrite(deps, rewrite())).toBe(
      'sentence changed since rewrite was proposed',
    );
  });
});

function result(
  rewrites: ProposedRewrite[],
  overrides: Partial<PropagationResult> = {},
  exec: Partial<ExecutionResult> = {},
): PropagationResult {
  return {
    producerId: 'train',
    executed: { exitCode: 0, timedOut: false, cancelled: false, ...exec } as ExecutionResult,
    updatedArtifacts: [{ artifactId: 'acc', oldHash: 'a', newHash: 'b', changed: true }],
    proposedRewrites: rewrites,
    rewriteAttempts: rewrites.length,
    ...overrides,
  };
}

describe('runRewriteApprovalFlow (RWR-17, RWR-18)', () => {
  it('shows the review with the plugin labels, applies an approved rewrite and marks onboarding once', async () => {
    const { fs, deps } = await setup();
    const prompts = new ScriptedPrompts().willApproveDiff(true).willNotify(undefined);
    let marked = 0;
    const summary = await runRewriteApprovalFlow(
      { ...deps, prompts, notifyRunFailure: () => {}, markApproved: () => void marked++ },
      [result([rewrite()])],
    );
    expect(summary).toEqual({ failures: 0, approved: 1, skipped: 0 });
    expect(marked).toBe(1);
    expect(prompts.callsOf('approveDiff')[0]?.args).toMatchObject({
      title: 'Proposed Prose Rewrite',
      originalLabel: 'Original',
      proposedLabel: 'Proposed',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    });
    expect(await fs.readText(`${ROOT}/main.tex`)).toContain('96 percent');
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      message: 'Regenerated 1 producer, 1 artifact updated, 1 rewrite proposed',
    });
  });

  it('leaves the file alone on Reject and counts a skip', async () => {
    const { fs, deps } = await setup();
    const prompts = new ScriptedPrompts().willApproveDiff(false).willNotify(undefined);
    const summary = await runRewriteApprovalFlow(
      { ...deps, prompts, notifyRunFailure: () => {}, markApproved: () => {} },
      [result([rewrite()])],
    );
    expect(summary).toEqual({ failures: 0, approved: 0, skipped: 1 });
    expect(await fs.readText(`${ROOT}/main.tex`)).toBe(TEXT);
  });

  it('skips a rewrite identical to its original without asking', async () => {
    const { deps } = await setup();
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const same = rewrite({ proposedSentence: ORIGINAL });
    const summary = await runRewriteApprovalFlow(
      { ...deps, prompts, notifyRunFailure: () => {}, markApproved: () => {} },
      [result([same])],
    );
    expect(summary).toEqual({ failures: 0, approved: 0, skipped: 0 });
    expect(prompts.callsOf('approveDiff')).toHaveLength(0);
  });

  it('warns "Rewrite skipped" when the second approved rewrite has stale offsets', async () => {
    const { deps } = await setup();
    const prompts = new ScriptedPrompts()
      .willApproveDiff(true)
      .willApproveDiff(true)
      .willNotify(undefined)
      .willNotify(undefined);
    const first = rewrite({ proposedSentence: `${ORIGINAL} Plus more words here.` });
    const second = rewrite({
      originalSentence: 'End.',
      proposedSentence: 'Finish.',
      sentenceStartOffset: TEXT.indexOf('End.'),
      sentenceEndOffset: TEXT.indexOf('End.') + 4,
    });
    const marked: number[] = [];
    const summary = await runRewriteApprovalFlow(
      { ...deps, prompts, notifyRunFailure: () => {}, markApproved: () => void marked.push(1) },
      [result([first, second])],
    );
    expect(summary).toEqual({ failures: 0, approved: 1, skipped: 1 });
    expect(marked).toEqual([1]);
    const warnings = prompts
      .callsOf('notify')
      .map((c) => c.args as { level: string; message: string });
    expect(warnings[0]).toMatchObject({
      level: 'warning',
      message: 'Rewrite skipped: sentence changed since rewrite was proposed',
    });
  });

  it('raises the run failure for failed results and summarises only the successful ones', async () => {
    const { deps } = await setup();
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const failed: PropagationResult[] = [];
    const summary = await runRewriteApprovalFlow(
      { ...deps, prompts, notifyRunFailure: (r) => void failed.push(r), markApproved: () => {} },
      [result([], { producerId: 'bad' }, { exitCode: 1 }), result([], { rewriteAttempts: 2 })],
    );
    expect(summary.failures).toBe(1);
    expect(failed.map((r) => r.producerId)).toEqual(['bad']);
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      message:
        'Regenerated 1 producer, 1 artifact updated, AI rewrite checked 2 passages, no wording change needed',
    });
  });

  it('gives no summary when every result failed', async () => {
    const { deps } = await setup();
    const prompts = new ScriptedPrompts();
    await runRewriteApprovalFlow(
      { ...deps, prompts, notifyRunFailure: () => {}, markApproved: () => {} },
      [result([], {}, { timedOut: true })],
    );
    expect(prompts.calls).toEqual([]);
  });
});

describe('runSuccessText', () => {
  it('uses singular and plural forms as the plugin does', () => {
    expect(runSuccessText(1, 1, 0)).toBe('Regenerated 1 producer, 1 artifact updated');
    expect(runSuccessText(2, 0, 3)).toBe(
      'Regenerated 2 producers, 0 artifacts updated, 3 rewrites proposed',
    );
    expect(runSuccessText(1, 1, 0, 1)).toBe(
      'Regenerated 1 producer, 1 artifact updated, AI rewrite checked 1 passage, no wording change needed',
    );
    expect(runSuccessText(1, 1, 1, 5)).toBe(
      'Regenerated 1 producer, 1 artifact updated, 1 rewrite proposed',
    );
  });
});
