import { describe, expect, it } from 'vitest';
import {
  parseManifestYaml,
  producerRunKind,
  producerRunsOnBuiltIn,
  producerRunSummary,
} from '../../src';
import { only } from './helpers';

/** Ported from `ManifestV2Test.kt` (the parse half; the write half is in ManifestWriteServiceTest). */

function parse(yaml: string) {
  return parseManifestYaml(yaml, 'manifest.yaml');
}

describe('ManifestV2Test', () => {
  it('testAVersionTwoManifestWithAPythonRunBlockGivesTheBuiltInRunnerWhatItNeeds', () => {
    const result = parse(`
version: 2
producers:
  - id: train
    run: {kind: python, script: scripts/train.py, interpreter: .venv/bin/python, args: [--fast, data/in.csv]}
    params:
      lr: {default: 0.1}
      epochs: {default: 10, type: int}
      model: {default: small, choices: [small, large]}
      seed: 7
      tag: {type: str}
    params_style: env
    target: cluster
    env: {A: "1"}
    cwd: work
    artifacts:
      - {id: acc, kind: value, path: out/m.json, selector: "$.acc"}
`);

    expect(result.problems).toEqual([]);
    const p = only(result.producers);
    expect(p.script).toBe('scripts/train.py');
    expect(p.interpreter).toBe('.venv/bin/python');
    expect(p.args).toEqual(['--fast', 'data/in.csv']);
    expect(p.env).toEqual({ A: '1' });
    expect(p.cwd).toBe('work');
    expect(producerRunKind(p)).toBe('python');
    expect(producerRunsOnBuiltIn(p)).toBe(true);
    expect(p.paramsStyle).toBe('env');
    expect(p.target).toBe('cluster');
    // The declarations are kept as written, including a bare default and an undefaulted one.
    expect(new Set(Object.keys(p.params!))).toEqual(
      new Set(['lr', 'epochs', 'model', 'seed', 'tag']),
    );
    expect(p.params!['lr']).toEqual({ default: 0.1 });
    expect(p.params!['epochs']).toEqual({ default: 10, type: 'int' });
    expect(p.params!['seed']).toBe(7);
    expect(p.params!['model']).toEqual({ default: 'small', choices: ['small', 'large'] });
    expect(p.run!['interpreter']).toBe('.venv/bin/python');
  });

  it('testACommandProducerIsKeptAndRunsOnAcadusExpOnly', () => {
    const result = parse(`
version: 2
producers:
  - id: prep
    run: {kind: command, argv: [make, data]}
    artifacts: [{id: d, kind: figure, path: out/d.png}]
  - id: shellp
    run: {kind: command, shell: "make data && python prep.py"}
    artifacts: [{id: e, kind: figure, path: out/e.png}]
`);
    expect(result.problems).toEqual([]);
    const [argv, shell] = result.producers;
    expect(argv!.script).toBe('');
    expect(producerRunKind(argv!)).toBe('command');
    expect(producerRunsOnBuiltIn(argv!)).toBe(false);
    expect(producerRunSummary(argv!)).toBe('make data');
    expect(producerRunSummary(shell!)).toBe('make data && python prep.py');
    expect((argv!.run!['argv'] as string[])[0]).toBe('make');
  });

  it('shows at most 60 characters of a command (PRV-05 acceptance)', () => {
    const long = 'x'.repeat(100);
    const p = only(
      parse(
        `version: 2\nproducers:\n  - {id: p, run: {kind: command, shell: "${long}"}, artifacts: []}\n`,
      ).producers,
    );
    expect(producerRunSummary(p)).toHaveLength(60);
  });

  it('testAnOtherKindIsKeptAsWritten', () => {
    const result = parse(`
version: 2
producers:
  - id: nb
    run: {kind: notebook, path: a.ipynb, cells: [1, 2]}
    artifacts: [{id: d, kind: figure, path: out/d.png}]
`);
    expect(result.problems).toEqual([]);
    const p = only(result.producers);
    expect(producerRunKind(p)).toBe('notebook');
    expect(p.run!['path']).toBe('a.ipynb');
    expect((p.run!['cells'] as number[]).length).toBe(2);
    expect(producerRunsOnBuiltIn(p)).toBe(false);
  });

  it('testScriptStaysTheShorthandAndVersionTwoStillReadsVersionOneFields', () => {
    const result = parse(`
version: 2
producers:
  - id: train
    script: scripts/train.py
    interpreter: python3
    args: [--x]
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    expect(result.problems).toEqual([]);
    const p = only(result.producers);
    expect(p.run ?? null).toBeNull();
    expect(p.script).toBe('scripts/train.py');
    expect(p.interpreter).toBe('python3');
    expect(p.args).toEqual(['--x']);
    expect(p.params ?? null).toBeNull();
    expect(p.target ?? null).toBeNull();
  });

  it('testAVersionOneManifestIsUnchangedAndV2KeysInItAreReported', () => {
    const result = parse(`
version: 1
producers:
  - id: train
    script: scripts/train.py
    target: cluster
    params: {lr: 0.1}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    const p = only(result.producers);
    expect(p.target ?? null).toBeNull();
    expect(p.params ?? null).toBeNull();
    expect(result.problems.map((m) => m.message).sort()).toEqual([
      "Producer 'train' has 'params', which needs manifest version 2",
      "Producer 'train' has 'target', which needs manifest version 2",
    ]);
  });

  it('testScriptAndRunTogetherAreReportedAndRunWins', () => {
    const result = parse(`
version: 2
producers:
  - id: train
    script: old.py
    run: {kind: python, script: new.py}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    expect(result.problems.map((m) => m.message)).toEqual([
      "Producer 'train' has both 'script' and 'run'; 'run' is used",
    ]);
    expect(only(result.producers).script).toBe('new.py');
  });

  it('testBadRunBlocksAndFieldsAreReportedAndTheProducerSkippedOrCleaned', () => {
    const result = parse(`
version: 2
producers:
  - id: nokind
    run: {script: a.py}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
  - id: noscript
    run: {kind: python}
    artifacts: [{id: b, kind: figure, path: out/b.png}]
  - id: notmap
    run: python
    artifacts: [{id: c, kind: figure, path: out/c.png}]
  - id: badstyle
    run: {kind: python, script: s.py}
    params_style: shout
    params: [1, 2]
    target: ""
    artifacts: [{id: d, kind: figure, path: out/d.png}]
`);
    expect(result.producers.map((p) => p.id)).toEqual(['badstyle']);
    const bad = only(result.producers);
    expect(bad.paramsStyle ?? null).toBeNull();
    expect(bad.params ?? null).toBeNull();
    expect(bad.target ?? null).toBeNull();
    const messages = result.problems.map((m) => m.message);
    expect(messages).toContain("'run' in producer 'nokind' missing 'kind'");
    expect(messages).toContain("'run' of kind python in producer 'noscript' missing 'script'");
    expect(messages).toContain("'run' in producer 'notmap' must be a map");
    expect(messages).toContain(
      "'params_style' in producer 'badstyle' must be one of args, env, both",
    );
    expect(messages).toContain("'params' in producer 'badstyle' must be a map");
    expect(messages).toContain("'target' in producer 'badstyle' must be a target name");
  });

  it('testAnUnsupportedVersionIsReportedAndParsedAsVersionTwo', () => {
    const result = parse(`
version: 3
producers:
  - id: p
    run: {kind: command, argv: [x]}
    artifacts: [{id: a, kind: figure, path: out/a.png}]
`);
    expect(result.problems.map((m) => m.message)).toEqual(['Unsupported manifest version: 3']);
    expect(result.producers).toHaveLength(1);
  });

  it('testAVersionTwoManifestWithAFloatLikeVersionIsStillRead', () => {
    expect(parse('version: 2.0\nproducers: []\n').problems).toEqual([]);
    expect(parse('version: 1.0\nproducers: []\n').problems).toEqual([]);
    expect(parse("version: 'two'\nproducers: []\n").problems).toHaveLength(1);
  });

  it('names the version in the unsupported-version problem the way Kotlin prints it', () => {
    const text = (yaml: string) => parse(yaml).problems.map((p) => p.message);
    expect(text('version: 1.5\nproducers: []\n')).toEqual(['Unsupported manifest version: 1.5']);
    expect(text('version: "2"\nproducers: []\n')).toEqual(['Unsupported manifest version: 2']);
    expect(text('producers: []\n')).toEqual(['Unsupported manifest version: null']);
    expect(text('version: ~\nproducers: []\n')).toEqual(['Unsupported manifest version: null']);
    expect(text('version: [1]\nproducers: []\n')).toEqual(['Unsupported manifest version: [1]']);
    expect(text('version: 0\nproducers: []\n')).toEqual(['Unsupported manifest version: 0']);
  });

  it('lists the producers of an unsupported version (PRV-01 acceptance)', () => {
    const result = parse('version: 3\nproducers:\n  - {id: p, script: s.py}\n');
    expect(result.producers.map((p) => p.id)).toEqual(['p']);
  });

  it('keeps an integer parameter an integer and a float a float in the kept JSON', () => {
    const p = only(
      parse(
        'version: 2\nproducers:\n  - {id: p, script: s.py, params: {a: 3, b: 0.5, c: [1, 2.5], d: ~, e: true, f: {g: x}}}\n',
      ).producers,
    );
    expect(p.params).toEqual({ a: 3, b: 0.5, c: [1, 2.5], d: null, e: true, f: { g: 'x' } });
  });

  it('accepts params_style args, env and both, and a target with surrounding text', () => {
    for (const style of ['args', 'env', 'both']) {
      const p = only(
        parse(
          `version: 2\nproducers:\n  - {id: p, script: s.py, params_style: ${style}, target: " gpu "}\n`,
        ).producers,
      );
      expect(p.paramsStyle).toBe(style);
      expect(p.target).toBe(' gpu ');
    }
    const blank = parse('version: 2\nproducers:\n  - {id: p, script: s.py, target: "   "}\n');
    expect(blank.problems.map((m) => m.message)).toEqual([
      "'target' in producer 'p' must be a target name",
    ]);
  });

  it('a run key that is null is reported as not a map', () => {
    const result = parse('version: 2\nproducers:\n  - {id: p, script: s.py, run: ~}\n');
    expect(result.problems.map((m) => m.message)).toEqual(["'run' in producer 'p' must be a map"]);
    expect(result.producers).toEqual([]);
  });
});
