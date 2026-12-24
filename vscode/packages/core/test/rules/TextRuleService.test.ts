import { describe, expect, it } from 'vitest';
import { ProvenanceGraphServiceKey } from '../../src/contracts';
import { TextRuleServiceKey } from '../../src/rules';
import { opsProject } from '../ops/opsProject';

const MANIFEST = `version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: []
    artifacts:
      - id: ours
        kind: value
        path: results/m.json
        selector: "$.ours"
        format: ".2f"
      - id: base
        kind: value
        path: results/m.json
        selector: "$.base"
        format: ".2f"
      - id: plot
        kind: figure
        path: results/plot.png
`;

const text = (sentence = 'Our model beats the baseline.', rule = 'ours > base'): string =>
  `\\documentclass{article}\n\\begin{document}\n% acadus:holds ${rule}\n${sentence}\n\\end{document}\n`;

async function project(main = text(), values = '{"ours": 0.914, "base": 0.871}') {
  const env = opsProject({
    '.acadus/manifest.yaml': MANIFEST,
    'scripts/train.py': '',
    'results/m.json': values,
    'paper/main.tex': main,
  });
  await env.workspace.get(ProvenanceGraphServiceKey).rebuild();
  const { fs } = env.workspace.platform;
  return {
    ...env,
    rules: env.workspace.get(TextRuleServiceKey),
    write: (file: string, content: string) => fs.writeFileAtomic(env.abs(file), content),
    read: (file: string) => fs.readText(env.abs(file)),
  };
}

const states = async (p: Awaited<ReturnType<typeof project>>) =>
  (await p.rules.check()).rules.map((r) => `${r.file}:${r.line} ${r.state}`);

describe('TextRuleService', () => {
  it('asks for a review of a new rule, and holds once a person accepted it', async () => {
    const p = await project();
    expect(await states(p)).toEqual(['paper/main.tex:3 needs_review']);
    expect(await p.rules.accept(() => true)).toHaveLength(1);
    expect(await states(p)).toEqual(['paper/main.tex:3 holds']);
  });

  it('finds a rule broken when the result file changes, without a model', async () => {
    const p = await project();
    await p.rules.accept(() => true);
    await p.write('results/m.json', '{"ours": 0.84, "base": 0.871}');
    const { rules } = await p.rules.check();
    expect(rules[0]?.state).toBe('broken');
    expect(rules[0]?.message).toBe(
      'This claim does not hold: ours > base (ours is 0.84, base is 0.871).',
    );
  });

  it('asks for a review again when the sentence changes, and drops the entry of the old sentence', async () => {
    const p = await project();
    await p.rules.accept(() => true);
    const before = await p.read('.acadus/rules.json');
    await p.write('paper/main.tex', text('Our model beats every baseline.'));
    expect(await states(p)).toEqual(['paper/main.tex:3 needs_review']);
    await p.rules.accept(() => true);
    const after = await p.read('.acadus/rules.json');
    expect(after).not.toBe(before);
    expect((JSON.parse(after) as { accepted: unknown[] }).accepted).toHaveLength(1);
  });

  it('never counts a rule it cannot test as passed', async () => {
    const p = await project(
      `${text('A.', 'ours > nobody')}% acadus:holds plot > 1\nB.\n% acadus:holds ours >\nC.\n`,
      '{"ours": 0.914, "base": 0.871}',
    );
    expect((await p.rules.check()).rules.map((r) => r.state)).toEqual([
      'cannot_check',
      'cannot_check',
      'invalid',
    ]);
  });

  it('reads a value that is missing from the result file as cannot check', async () => {
    const p = await project(text(), '{"ours": 0.914}');
    expect((await p.rules.check()).rules[0]?.state).toBe('cannot_check');
  });

  it('reports an unreadable rules file and does not replace it', async () => {
    const p = await project();
    await p.write('.acadus/rules.json', '<<<<<<< HEAD');
    expect((await p.rules.check()).problem).toContain('.acadus/rules.json');
    await expect(p.rules.accept(() => true)).rejects.toThrow('.acadus/rules.json');
    expect(await p.read('.acadus/rules.json')).toBe('<<<<<<< HEAD');
  });
});
