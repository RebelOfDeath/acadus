import { describe, expect, it } from 'vitest';
import { computeDiagnostics, MANIFEST_FILE } from '../../../src/views/model/diagnostics';
import { artifact, binding, producer, snapshot } from './fixtures';

const texts: Record<string, string> = {
  'paper/main.tex': 'Accuracy is \\acadusvalue{acc}.\nAnd \\acadusvalue{ghost} too.\n',
};
const read = (path: string) => Promise.resolve(texts[path]);

describe('computeDiagnostics', () => {
  const state = snapshot({
    producers: [producer('p', { artifacts: [artifact('acc')] })],
    bindings: [
      { ...binding('acc', 'paper/main.tex', 12), endOffset: 30 },
      { ...binding('ghost', 'paper/main.tex', 40), endOffset: 60 },
    ],
    stale: [{ artifactId: 'acc', reason: 'INPUT_CHANGED' }],
    problems: [{ message: 'Duplicate id', path: 'a/manifest.yaml' }, { message: 'Broken YAML' }],
  });

  it('reports errors for problems and unknown ids, and a warning for a stale binding', async () => {
    const result = await computeDiagnostics(state, read);
    expect(result.get('a/manifest.yaml')?.[0]).toMatchObject({
      severity: 'error',
      message: 'Duplicate id',
      code: 'manifest-problem',
    });
    expect(result.get(MANIFEST_FILE)?.[0]).toMatchObject({ message: 'Broken YAML' });
    const tex = result.get('paper/main.tex') ?? [];
    expect(tex.map((d) => [d.severity, d.code])).toEqual([
      ['warning', 'stale-artifact'],
      ['error', 'unknown-artifact'],
    ]);
    expect(tex[0]?.message).toBe("'acc' is out of date: input changed.");
    expect(tex[0]?.start).toEqual({ line: 0, character: 12 });
    expect(tex[1]?.start).toEqual({ line: 1, character: 9 });
  });

  it('puts a diagnostic on the first line when the file cannot be read', async () => {
    const result = await computeDiagnostics(state, () => Promise.reject(new Error('gone')));
    expect(
      result.get('paper/main.tex')?.every((d) => d.start.line === 0 && d.start.character === 0),
    ).toBe(true);
  });

  it('reads each file once however many bindings it holds', async () => {
    let reads = 0;
    await computeDiagnostics(state, (path) => {
      reads++;
      return read(path);
    });
    expect(reads).toBe(1);
  });

  it('has nothing to report for a fresh project', async () => {
    const fresh = snapshot({
      producers: [producer('p', { artifacts: [artifact('acc')] })],
      bindings: [binding('acc')],
    });
    expect((await computeDiagnostics(fresh, read)).size).toBe(0);
  });
});
