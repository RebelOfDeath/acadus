import { describe, expect, it } from 'vitest';
import { BasicManifestReader } from '../../src/implementation';

const reader = new BasicManifestReader();
const IDEA = 'idea-trust-probe-l5hip2';

describe('the stand-in manifest reader', () => {
  it('reads producers with their scripts, artifacts and tests', () => {
    const text = `version: 1
producers:
  - id: probe
    script: scripts/probe.py
    inputs: data/in.csv
    args: [--fast]
    env: {A: 1, B: x}
    cwd: sub
    artifacts:
      - {id: m, kind: value, path: out/m.json, selector: "$.m"}
      - {id: f, kind: FIGURE, path: out/f.pdf}
      - kind: values
        path: out/all.json
        prefix: all_
        entries:
          a: {selector: "$.a", format: "%.2f"}
          b: {}
    tests:
      - idea: ${IDEA}
        version: 2
`;
    const { producers, problems } = reader.parse(text, 'm.yaml');
    expect(problems).toEqual([]);
    expect(producers).toHaveLength(1);
    expect(producers[0]).toMatchObject({
      id: 'probe',
      script: 'scripts/probe.py',
      interpreter: 'project',
      inputs: ['data/in.csv'],
      args: ['--fast'],
      env: { A: '1', B: 'x' },
      cwd: 'sub',
      tests: [{ idea: IDEA, version: 2 }],
    });
    expect(producers[0]?.artifacts.map((a) => [a.id, a.kind])).toEqual([
      ['m', 'value'],
      ['f', 'figure'],
      ['all_a', 'value'],
      ['all_b', 'value'],
    ]);
  });

  it('reads a version 2 producer with a run block', () => {
    const text = `version: 2
producers:
  - id: py
    run: {kind: python, script: a.py, interpreter: /opt/py, args: [x]}
    args: [y]
    target: box
  - id: cmd
    run: {kind: command, argv: [make, all]}
    params_style: env
    params: {n: 3}
`;
    const { producers, problems } = reader.parse(text, 'm.yaml');
    expect(problems).toEqual([]);
    expect(producers[0]).toMatchObject({
      id: 'py',
      script: 'a.py',
      interpreter: '/opt/py',
      args: ['x', 'y'],
      target: 'box',
    });
    expect(producers[1]).toMatchObject({
      id: 'cmd',
      script: '',
      paramsStyle: 'env',
      params: { n: 3 },
    });
    expect(producers[1]?.run).toEqual({ kind: 'command', argv: ['make', 'all'] });
  });

  it('skips a bad producer and reports it, keeping the others', () => {
    const text = 'version: 1\nproducers:\n  - id: broken\n  - id: good\n    script: g.py\n';
    const { producers, problems } = reader.parse(text, 'm.yaml');
    expect(producers.map((p) => p.id)).toEqual(['good']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("producers[0] 'broken'");
    expect(problems[0]).toContain('script');
  });

  it('reports duplicate producer ids', () => {
    const text = 'version: 1\nproducers:\n  - {id: a, script: a.py}\n  - {id: a, script: b.py}\n';
    const { producers, problems } = reader.parse(text, 'm.yaml');
    expect(producers).toHaveLength(1);
    expect(problems).toEqual(["producers[1] 'a': duplicate producer id 'a'"]);
  });

  it('an empty file, a missing producers key and a null one have no producers and no problems', () => {
    for (const text of ['', '# only a comment\n', 'version: 1\n', 'version: 2\nproducers:\n']) {
      expect(reader.parse(text, 'm.yaml')).toEqual({ producers: [], problems: [] });
    }
  });

  it('reports YAML that does not parse, a document that is not a mapping, and an unknown version', () => {
    expect(reader.parse('version: [', 'm.yaml').problems[0]).toMatch(/^m\.yaml: /);
    expect(reader.parse('- a\n- b\n', 'm.yaml').problems).toEqual([
      'm.yaml: the manifest must be a mapping',
    ]);
    expect(reader.parse('version: 3\nproducers: []\n', 'm.yaml').problems).toEqual([
      "m.yaml: unsupported manifest version '3'",
    ]);
    expect(reader.parse('producers: []\n', 'm.yaml').problems).toEqual([
      "m.yaml: unsupported manifest version 'undefined'",
    ]);
    expect(reader.parse('version: 1\nproducers: nope\n', 'm.yaml').problems).toEqual([
      "m.yaml: 'producers' must be a list",
    ]);
  });

  it('refuses version 2 keys in a version 1 manifest', () => {
    const { producers, problems } = reader.parse(
      'version: 1\nproducers:\n  - {id: a, script: a.py, target: box}\n',
      'm.yaml',
    );
    expect(producers).toEqual([]);
    expect(problems[0]).toContain('needs manifest version 2');
  });

  it('two reads of the same text give equal producers, so a change can be detected by comparison', () => {
    const text = 'version: 1\nproducers:\n  - {id: a, script: a.py}\n';
    expect(reader.parse(text, 'x').producers).toEqual(reader.parse(text, 'y').producers);
    expect(reader.parse(text, 'x').producers).not.toEqual(
      reader.parse('version: 1\nproducers:\n  - {id: a, script: b.py}\n', 'x').producers,
    );
  });

  it('survives garbage without throwing', () => {
    for (const text of [
      '\u0000',
      '{{{',
      'version: 1\nproducers: [1, null, "x", []]',
      '!!binary x',
    ]) {
      expect(() => reader.parse(text, 'm.yaml')).not.toThrow();
    }
  });
});
