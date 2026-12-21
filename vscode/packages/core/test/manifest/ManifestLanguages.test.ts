import { describe, expect, it } from 'vitest';
import { parseManifestYaml, producerRunKind, producerRunsOnBuiltIn } from '../../src';
import { FileSystemTree } from '../../src/node';
import { inputPaths } from '../../src/runformat';
import { InMemoryFileSystem } from '../../src/testing';
import { only } from './helpers';

function parse(yaml: string) {
  return parseManifestYaml(yaml, 'manifest.yaml');
}

const KINDS = [
  ['r', 'analysis/fit.R'],
  ['julia', 'analysis/fit.jl'],
  ['matlab', 'analysis/fit.m'],
  ['octave', 'analysis/fit.m'],
  ['stata', 'analysis/fit.do'],
] as const;

describe('interpreted run kinds (r, julia, matlab, octave, stata)', () => {
  it.each(KINDS)('reads a %s block like a python block', (kind, script) => {
    const result = parse(`
version: 2
producers:
  - id: fit
    run: {kind: ${kind}, script: ${script}, interpreter: /opt/bin/tool, args: [--fast, data/in.csv]}
    artifacts:
      - {id: fig_a, kind: figure, path: out/a.png}
`);
    expect(result.problems).toEqual([]);
    const p = only(result.producers);
    expect(p.script).toBe(script);
    expect(p.interpreter).toBe('/opt/bin/tool');
    expect(p.args).toEqual(['--fast', 'data/in.csv']);
    expect(producerRunKind(p)).toBe(kind);
    expect(producerRunsOnBuiltIn(p)).toBe(false);
    expect(p.run!['script']).toBe(script);
  });

  it.each(KINDS)('reports a %s block without a script and skips the producer', (kind) => {
    const result = parse(`
version: 2
producers:
  - id: fit
    run: {kind: ${kind}}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    expect(result.producers).toEqual([]);
    expect(result.problems.map((m) => m.message)).toEqual([
      `'run' of kind ${kind} in producer 'fit' missing 'script'`,
    ]);
  });

  it.each(['matlab', 'stata'])('allows only params_style env for %s', (kind) => {
    for (const style of ['args', 'both']) {
      const result = parse(`
version: 2
producers:
  - id: fit
    run: {kind: ${kind}, script: a.x}
    params_style: ${style}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
      expect(result.problems.map((m) => m.message)).toEqual([
        `'params_style' in producer 'fit' must be 'env' for a ${kind} run: parameters reach it as environment variables only`,
      ]);
    }
    const ok = parse(`
version: 2
producers:
  - id: fit
    run: {kind: ${kind}, script: a.x}
    params_style: env
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    expect(ok.problems).toEqual([]);
  });

  it.each(['r', 'julia', 'octave'])('takes every params_style for %s', (kind) => {
    for (const style of ['args', 'env', 'both']) {
      const result = parse(`
version: 2
producers:
  - id: fit
    run: {kind: ${kind}, script: a.x}
    params_style: ${style}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
      expect(result.problems).toEqual([]);
    }
  });

  it('keeps a command block as it was', () => {
    const result = parse(`
version: 2
producers:
  - id: sim
    run: {kind: command, argv: [make]}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    expect(only(result.producers).script).toBe('');
  });

  it.each(KINDS)('makes the %s script an input of the fingerprint', async (kind, script) => {
    const result = parse(`
version: 2
producers:
  - id: fit
    run: {kind: ${kind}, script: ${script}}
    inputs: [data/in.csv]
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    const fs = new InMemoryFileSystem();
    fs.setFile(`/p/${script}`, 'x');
    fs.setFile('/p/data/in.csv', '1');
    const paths = await inputPaths(new FileSystemTree(fs, '/p'), only(result.producers));
    expect(paths).toEqual(['data/in.csv', script].sort());
  });
});
