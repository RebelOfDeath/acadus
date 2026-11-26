import { describe, expect, it } from 'vitest';
import { ClaimGroundingServiceKey } from '../../src/grounding';
import { producer, propagationFixture, type PropagationFixture, valueArtifact } from './fakes';

const ACC = valueArtifact('acc', 'results/metrics.json', '$.accuracy', '.2%');

const MAIN =
  '\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\nThe accuracy is \\acadusvalue{acc} on the test set.\n\\end{document}';

async function project(
  generatedValueText: string,
  extra: Record<string, string> = {},
): Promise<PropagationFixture> {
  const f = propagationFixture(
    {
      'results/metrics.json': '{"accuracy": 0.924}',
      'paper/main.tex': MAIN,
      // The rendered text of a LaTeX value binding comes only from the generated values file.
      'acadus-values.tex': `\\expandafter\\def\\csname acadus@acc\\endcsname{${generatedValueText.replace('%', '\\%')}}\n`,
      ...extra,
    },
    [producer('train', 'scripts/train.py', [ACC])],
  );
  await f.graph.rebuild();
  return f;
}

describe('ClaimGroundingTest (ported, MAN-18, RWR-22)', () => {
  it('testValueMatchesSourceNoProblems', async () => {
    const f = await project('92.40%');
    expect(await f.workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);
  });

  it('testValueMismatchDetected', async () => {
    const f = await project('99.99%');
    const problems = await f.workspace.get(ClaimGroundingServiceKey).verifyValues();
    expect(problems).toHaveLength(1);
    expect(problems[0]!.binding.artifactId).toBe('acc');
    expect(problems[0]!.expected).toBe('92.40%');
    expect(problems[0]!.actual).toBe('99.99%');
  });

  it('testHandEditedValueDetected', async () => {
    const f = await project('92.40%');
    const grounding = f.workspace.get(ClaimGroundingServiceKey);
    expect(await grounding.verifyValues()).toEqual([]);
    const content = await f.read('acadus-values.tex');
    await f.write('acadus-values.tex', content.replace('92.40', '95.00'));
    await f.graph.rebuild();
    const problems = await grounding.verifyValues();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ expected: '92.40%', actual: '95.00%' });
  });

  it('testMultipleValuesVerified', async () => {
    const f = propagationFixture(
      {
        'results/metrics.json': '{"accuracy": 0.924, "loss": 0.150}',
        'paper/main.tex': 'Accuracy: \\acadusvalue{acc}, loss: \\acadusvalue{loss_val}.',
        'acadus-values.tex':
          '\\expandafter\\def\\csname acadus@acc\\endcsname{92.40\\%}\n\\expandafter\\def\\csname acadus@loss_val\\endcsname{0.150}',
      },
      [
        producer('train', 'scripts/train.py', [
          ACC,
          valueArtifact('loss_val', 'results/metrics.json', '$.loss', '.3f'),
        ]),
      ],
    );
    await f.graph.rebuild();
    expect(await f.workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);
  });

  it('one problem per mismatching binding, in order', async () => {
    const f = await project('1.00%', {
      'paper/main.tex': `${MAIN}\nAgain \\acadusvalue{acc}.`,
    });
    const problems = await f.workspace.get(ClaimGroundingServiceKey).verifyValues();
    expect(problems.map((p) => p.actual)).toEqual(['1.00%', '1.00%']);
    expect(problems[0]!.binding.startOffset).toBeLessThan(problems[1]!.binding.startOffset);
  });

  it('a binding without rendered text is skipped (no values file yet)', async () => {
    const f = propagationFixture(
      { 'results/metrics.json': '{"accuracy": 0.924}', 'paper/main.tex': MAIN },
      [producer('train', 'scripts/train.py', [ACC])],
    );
    await f.graph.rebuild();
    expect(await f.workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);
  });

  it('an artifact whose current value cannot be extracted is skipped', async () => {
    const f = await project('1.00%', { 'results/metrics.json': 'garbage' });
    expect(await f.workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);
  });

  it('figure artifacts are not checked', async () => {
    const f = propagationFixture(
      { 'paper/main.tex': '% acadus:figure id=fig\n\\includegraphics{a.png}', 'a.png': 'x' },
      [producer('p', 's.py', [{ id: 'fig', kind: 'figure', path: 'a.png' }])],
    );
    await f.graph.rebuild();
    expect(await f.workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);
  });

  it('testValueGroundingWithGeneratedFile (LaTeXPropagationTest): the binding shows the unescaped text', async () => {
    const f = await project('92.40%');
    const [binding] = f.graph.bindingsForArtifact('acc');
    expect(binding!.renderedText).toBe('92.40%');
  });
});
