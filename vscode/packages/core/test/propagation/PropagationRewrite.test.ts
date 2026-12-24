import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION, operation } from '../../src/contracts';
import type { ProposedRewrite } from '../../src/model/propagation';
import { tryApplyRewrite } from '../../src/propagation';
import { ClaimGroundingServiceKey } from '../../src/grounding';
import { producer, propagationFixture, type PropagationFixture, valueArtifact } from './fakes';

const ACC = valueArtifact('acc', 'results/metrics.json', '$.accuracy', '.2%');
const F1 = valueArtifact('f1', 'results/metrics.json', '$.f1', '.2%');

const PARAGRAPH =
  'Our model reached an accuracy of \\acadusvalue{acc}, demonstrating strong generalization across all three classes.';
const MAIN = `\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\n\n${PARAGRAPH}\n\n\\end{document}`;

function fixture(
  main = MAIN,
  artifacts = [ACC],
  extra: Record<string, string> = {},
): PropagationFixture {
  let run = 0;
  const f = propagationFixture(
    { 'results/metrics.json': '{"accuracy": 0.95, "f1": 0.9}', 'paper/main.tex': main, ...extra },
    [producer('train', 'scripts/train.py', artifacts, ['data/raw.csv'])],
    (fx) => {
      fx.platform.settings.setRaw('acadus.ai.rewriteOnRegenerate', true, 'user');
      fx.execution.handler = async () => {
        run++;
        await fx.write(
          'results/metrics.json',
          run === 1 ? '{"accuracy": 0.95, "f1": 0.9}' : '{"accuracy": 0.10, "f1": 0.2}',
        );
        return { exitCode: 0, stdout: 'Training complete', stderr: '', durationMs: 500 };
      };
      fx.rewrite.handler = (r) =>
        r.sentence.replace('strong generalization', 'poor generalization due to overfitting');
    },
  );
  return f;
}

async function twoRuns(f: PropagationFixture) {
  await f.graph.rebuild();
  const first = await f.propagation.regenerateProducer('train', NO_OPERATION);
  const second = await f.propagation.regenerateProducer('train', NO_OPERATION);
  return { first, second };
}

describe('PropagationRewriteTest (ported, MAN-17, RWR-10)', () => {
  it('asks no model unless the person switched it on', async () => {
    const f = fixture();
    f.platform.settings.setRaw('acadus.ai.rewriteOnRegenerate', false, 'user');
    const { second } = await twoRuns(f);
    expect(second.updatedArtifacts[0]?.changed).toBe(true);
    expect(second).toMatchObject({ proposedRewrites: [], rewriteAttempts: 0 });
    expect(f.rewrite.requests).toEqual([]);
  });

  it('testRegenerateProposesRewriteWhenBoundValueChanges', async () => {
    const f = fixture();
    const { first, second } = await twoRuns(f);
    expect(first.executed.exitCode).toBe(0);
    expect(first.proposedRewrites).toEqual([]); // nothing was rendered yet, so no baseline

    expect(second.executed.exitCode).toBe(0);
    expect(second.proposedRewrites).toHaveLength(1);
    const rewrite = second.proposedRewrites[0]!;
    expect(rewrite.binding.artifactId).toBe('acc');
    expect(f.rewrite.requests).toHaveLength(1);
    expect(f.rewrite.requests[0]).toMatchObject({
      oldValue: '95.00%',
      newValue: '10.00%',
      isLaTeX: true,
    });
    expect(rewrite.originalSentence).toContain('\\acadusvalue{acc}');
    expect(rewrite.originalSentence).toContain('strong generalization');
    expect(rewrite.proposedSentence).toContain('poor generalization due to overfitting');
    expect(rewrite.proposedSentence).toContain('\\acadusvalue{acc}');
    expect(rewrite.manuscriptPath).toBe('paper/main.tex');

    // The stored offsets point at exactly the original passage in the live document.
    const live = await f.platform.documents.readText(f.abs('paper/main.tex'));
    expect(live.slice(rewrite.sentenceStartOffset, rewrite.sentenceEndOffset)).toBe(
      rewrite.originalSentence,
    );

    // The apply path the review uses when the user accepts.
    expect(await tryApplyRewrite(f.workspace, rewrite)).toBeUndefined();
    const updated = await f.read('paper/main.tex');
    expect(updated).toContain('poor generalization due to overfitting');
    expect(updated).not.toContain('strong generalization');
    expect(updated).toContain('\\acadusvalue{acc}');
  });

  it('testGroundingStaysCleanAfterRewriteBecauseMacroIsUntouched', async () => {
    const f = fixture();
    const { second } = await twoRuns(f);
    expect(await tryApplyRewrite(f.workspace, second.proposedRewrites[0]!)).toBeUndefined();
    await f.graph.rebuild();
    expect(await f.workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);
  });

  it('the macros are never replaced by their value', async () => {
    const f = fixture();
    await twoRuns(f);
    expect(await f.read('paper/main.tex')).toBe(MAIN);
  });

  it('an unchanged reply is not a proposal, but the attempt is counted', async () => {
    const f = fixture();
    f.rewrite.handler = (r) => r.sentence;
    const { second } = await twoRuns(f);
    expect(second.proposedRewrites).toEqual([]);
    expect(second.rewriteAttempts).toBe(1);
  });

  it('a run with no changed value asks nothing', async () => {
    const f = fixture();
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    f.execution.handler = () => ({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 });
    const again = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(again.rewriteAttempts).toBe(0);
    expect(f.rewrite.requests).toHaveLength(1 - 1);
  });
});

describe('one proposal per paragraph and the value context (MAN-17, RWR-10)', () => {
  const both = `\\documentclass{article}\n\\begin{document}\n\nAccuracy \\acadusvalue{acc} and F1 \\acadusvalue{f1} look strong, so strong generalization holds.\n\n\\end{document}`;

  it('two changed macros in one paragraph give one request whose context names the sibling', async () => {
    const f = fixture(both, [ACC, F1]);
    const { second } = await twoRuns(f);
    expect(f.rewrite.requests).toHaveLength(1);
    expect(f.rewrite.requests[0]!.valueContext).toBe('- f1: was 90.00%, now 20.00%');
    expect(second.proposedRewrites).toHaveLength(1);
    expect(second.rewriteAttempts).toBe(1);
  });

  it('a sibling that did not change is described as unchanged', async () => {
    const f = fixture(both, [ACC, F1]);
    f.execution.handler = (() => {
      let run = 0;
      return async () => {
        run++;
        await f.write(
          'results/metrics.json',
          run === 1 ? '{"accuracy": 0.95, "f1": 0.9}' : '{"accuracy": 0.10, "f1": 0.9}',
        );
        return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
      };
    })();
    await twoRuns(f);
    expect(f.rewrite.requests).toHaveLength(1);
    expect(f.rewrite.requests[0]!.valueContext).toBe('- f1: 90.00% (unchanged)');
  });

  it('a paragraph that mentions no other value has no context block', async () => {
    const f = fixture();
    await twoRuns(f);
    expect(f.rewrite.requests[0]).not.toHaveProperty('valueContext');
  });

  it('a macro of an artifact outside this producer is not described', async () => {
    const f = fixture(MAIN.replace('across all', 'across all \\acadusvalue{other}'), [ACC]);
    await twoRuns(f);
    expect(f.rewrite.requests[0]).not.toHaveProperty('valueContext');
  });

  it('a value cited in two paragraphs is asked about twice', async () => {
    const main = `\\begin{document}\n\nFirst \\acadusvalue{acc} strong generalization.\n\nSecond \\acadusvalue{acc} again.\n\\end{document}`;
    const f = fixture(main);
    const { second } = await twoRuns(f);
    expect(f.rewrite.requests).toHaveLength(2);
    expect(second.rewriteAttempts).toBe(2);
    expect(second.proposedRewrites).toHaveLength(1);
    const [r1] = second.proposedRewrites as [ProposedRewrite];
    expect(r1.sentenceStartOffset).toBeGreaterThan(0);
  });

  it('the same macro twice in one paragraph is asked about once', async () => {
    const main = `\\begin{document}\n\n\\acadusvalue{acc} then \\acadusvalue{acc}, strong generalization.\n\\end{document}`;
    const f = fixture(main);
    await twoRuns(f);
    expect(f.rewrite.requests).toHaveLength(1);
  });

  it('blank lines with spaces and CRLF line breaks end the paragraph sent to the model', async () => {
    for (const eol of ['\n', '\r\n']) {
      const main = [
        'Before.',
        '   ',
        `Our accuracy \\acadusvalue{acc} is strong generalization.`,
        '\t',
        'After.',
      ].join(eol);
      const f = fixture(main);
      await twoRuns(f);
      expect(f.rewrite.requests[0]!.sentence).toBe(
        'Our accuracy \\acadusvalue{acc} is strong generalization.',
      );
    }
  });

  it('only .tex bindings are considered', async () => {
    const f = fixture();
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    await f.graph.rebuild();
    const graph = f.graph.graph();
    f.graph.graph().bindings.push({
      artifactId: 'acc',
      manuscriptPath: 'paper/notes.md',
      startOffset: 0,
      endOffset: 5,
      kind: 'value',
      renderedText: '95.00%',
    });
    await f.write('paper/notes.md', 'acc here');
    expect(graph.bindings.some((b) => b.manuscriptPath.endsWith('.md'))).toBe(true);
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(f.rewrite.requests.every((r) => r.sentence.includes('\\acadusvalue'))).toBe(true);
  });

  it('a binding whose file is gone is skipped', async () => {
    const f = fixture();
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    await f.platform.fs.remove(f.abs('paper/main.tex'));
    const second = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(second.rewriteAttempts).toBe(0);
    expect(second.proposedRewrites).toEqual([]);
  });

  it('a failing backend does not fail the propagation: the values are still written', async () => {
    const f = fixture();
    f.rewrite.handler = () => {
      throw new Error('model offline');
    };
    const { second } = await twoRuns(f);
    expect(second.executed.exitCode).toBe(0);
    expect(second.proposedRewrites).toEqual([]);
    expect(second.rewriteAttempts).toBe(1);
    expect(await f.read('acadus-values.tex')).toContain('10.00');
    expect(
      f.platform.log.entries.some((e) =>
        /Rewrite proposal for paper\/main\.tex failed/.test(String(e.message)),
      ),
    ).toBe(true);
  });

  it('a cancelled operation stops asking the model but still finishes the propagation', async () => {
    const source = new CancellationTokenSource();
    const f = fixture();
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    source.cancel();
    const second = await f.propagation.regenerateProducer(
      'train',
      operation({ token: source.token }),
    );
    expect(f.rewrite.requests).toEqual([]);
    expect(second.executed.exitCode).toBe(0);
    expect(f.graph.graph().fingerprints['train']).toBeDefined();
  });

  it('works on a CRLF manuscript: offsets are in the normalised text and the file keeps its line endings', async () => {
    const crlf = MAIN.replaceAll('\n', '\r\n');
    const f = fixture(crlf);
    const { second } = await twoRuns(f);
    const rewrite = second.proposedRewrites[0]!;
    const normalised = await f.platform.documents.readText(f.abs('paper/main.tex'));
    expect(normalised).not.toContain('\r');
    expect(normalised.slice(rewrite.sentenceStartOffset, rewrite.sentenceEndOffset)).toBe(
      rewrite.originalSentence,
    );
    expect(await tryApplyRewrite(f.workspace, rewrite)).toBeUndefined();
    const onDisk = await f.read('paper/main.tex');
    expect(onDisk).toContain('poor generalization');
    expect(onDisk.replaceAll('\r\n', '').includes('\n')).toBe(false);
    expect(onDisk.split('\r\n')).toHaveLength(MAIN.split('\n').length);
  });

  it('a manuscript with unicode before the paragraph keeps its offsets', async () => {
    const f = fixture(`Zürich 🎓 日本語\n\n${PARAGRAPH}\n`);
    const { second } = await twoRuns(f);
    expect(await tryApplyRewrite(f.workspace, second.proposedRewrites[0]!)).toBeUndefined();
    expect(await f.read('paper/main.tex')).toContain('poor generalization');
  });
});

describe('tryApplyRewrite (RWR-19)', () => {
  const rewrite = (over: Partial<ProposedRewrite> = {}): ProposedRewrite => ({
    binding: {
      artifactId: 'acc',
      manuscriptPath: 'paper/main.tex',
      startOffset: 0,
      endOffset: 1,
      kind: 'value',
    },
    originalSentence: 'old words',
    proposedSentence: 'new words',
    manuscriptPath: 'paper/main.tex',
    sentenceStartOffset: 7,
    sentenceEndOffset: 16,
    ...over,
  });
  const setup = () => fixture('Intro.\nold words\nEnd.', [ACC]);

  it('replaces the text at the stored offsets as one edit and saves', async () => {
    const f = setup();
    expect(await tryApplyRewrite(f.workspace, rewrite())).toBeUndefined();
    expect(await f.read('paper/main.tex')).toBe('Intro.\nnew words\nEnd.');
    expect(f.platform.documents.edits.at(-1)!.options).toMatchObject({ save: true });
  });

  it('uses the replacement text the caller edited', async () => {
    const f = setup();
    expect(await tryApplyRewrite(f.workspace, rewrite(), 'edited by hand')).toBeUndefined();
    expect(await f.read('paper/main.tex')).toBe('Intro.\nedited by hand\nEnd.');
  });

  it('reads unsaved editor text: a passage the user already changed in the editor is skipped', async () => {
    const f = setup();
    await f.platform.documents.open(f.abs('paper/main.tex'));
    f.platform.documents.typeInto(f.abs('paper/main.tex'), 'Intro.\nold wurds\nEnd.');
    expect(await tryApplyRewrite(f.workspace, rewrite())).toBe(
      'sentence changed since rewrite was proposed',
    );
  });

  it('applies to the open editor document and leaves it saved', async () => {
    const f = setup();
    await f.platform.documents.open(f.abs('paper/main.tex'));
    expect(await tryApplyRewrite(f.workspace, rewrite())).toBeUndefined();
    expect(await f.platform.documents.readText(f.abs('paper/main.tex'))).toBe(
      'Intro.\nnew words\nEnd.',
    );
    expect(await f.platform.documents.isDirty(f.abs('paper/main.tex'))).toBe(false);
  });

  it('reports why a rewrite is skipped', async () => {
    const f = setup();
    expect(await tryApplyRewrite(f.workspace, rewrite({ manuscriptPath: 'paper/gone.tex' }))).toBe(
      'paper/gone.tex not found',
    );
    expect(await tryApplyRewrite(f.workspace, rewrite({ sentenceEndOffset: 999 }))).toBe(
      'document changed since rewrite was proposed',
    );
    expect(
      await tryApplyRewrite(f.workspace, rewrite({ originalSentence: 'something else' })),
    ).toBe('sentence changed since rewrite was proposed');
    expect(await f.read('paper/main.tex')).toBe('Intro.\nold words\nEnd.');
  });

  it('a second rewrite at stale offsets of the same file is skipped, the first one applied', async () => {
    const f = fixture('AAA old words BBB second text CCC', [ACC]);
    const first = rewrite({
      originalSentence: 'old words',
      proposedSentence: 'a much longer replacement',
      sentenceStartOffset: 4,
      sentenceEndOffset: 13,
    });
    const second = rewrite({
      originalSentence: 'second text',
      proposedSentence: 'x',
      sentenceStartOffset: 18,
      sentenceEndOffset: 29,
    });
    expect(await tryApplyRewrite(f.workspace, first)).toBeUndefined();
    expect(await tryApplyRewrite(f.workspace, second)).toBe(
      'sentence changed since rewrite was proposed',
    );
  });

  it('without offsets the first exact occurrence is replaced', async () => {
    const f = setup();
    const noOffsets = rewrite({ sentenceStartOffset: -1, sentenceEndOffset: -1 });
    expect(await tryApplyRewrite(f.workspace, noOffsets)).toBeUndefined();
    expect(await f.read('paper/main.tex')).toBe('Intro.\nnew words\nEnd.');
    expect(await tryApplyRewrite(f.workspace, noOffsets)).toBe('sentence not found in document');
  });

  it('a replacement that contains dollar signs is inserted as written', async () => {
    const f = setup();
    expect(
      await tryApplyRewrite(f.workspace, rewrite({ proposedSentence: 'costs $& $1 $$' })),
    ).toBeUndefined();
    expect(await f.read('paper/main.tex')).toBe('Intro.\ncosts $& $1 $$\nEnd.');
  });
});
