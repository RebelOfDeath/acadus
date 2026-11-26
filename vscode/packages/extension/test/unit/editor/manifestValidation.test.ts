import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateManifest } from '../../../src/editor/manifestValidation';

const schema: unknown = JSON.parse(
  readFileSync(
    path.resolve(
      import.meta.dirname,
      '../../../../core/resources/schemas/acadus-manifest.schema.json',
    ),
    'utf8',
  ),
);

const GOOD = `version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: [data/iris.csv]
    artifacts:
      - id: acc
        kind: value
        path: results/metrics.json
        selector: $.accuracy
      - id: fig_loss
        kind: figure
        path: figures/loss.pdf
`;

function messages(text: string): string[] {
  return validateManifest(text, schema).map((i) => `${i.start.line}:${i.message}`);
}

describe('validateManifest (PRV-16, DSK-03)', () => {
  it('finds nothing wrong in the manifests of the plugin examples', () => {
    const root = path.resolve(
      import.meta.dirname,
      '../../../../test-fixtures/fixtures/plugin-examples',
    );
    for (const example of ['iris-classification', 'acadus-demo-latex']) {
      const text = readFileSync(path.join(root, example, '.acadus', 'manifest.yaml'), 'utf8');
      expect(validateManifest(text, schema), example).toEqual([]);
    }
  });

  it('accepts a valid manifest, the values shorthand and a version 2 run block', () => {
    expect(validateManifest(GOOD, schema)).toEqual([]);
    expect(
      validateManifest(
        `version: 2
producers:
  - id: p
    run: {kind: command, argv: [make, all]}
    artifacts:
      - {id: a, kind: value, path: out.json, selector: $.a}
  - id: q
    script: s.py
    artifacts:
      - kind: values
        path: r.json
        prefix: x_
        entries:
          n: {selector: $.n}
`,
        schema,
      ),
    ).toEqual([]);
  });

  it('reports a missing path on the artifact that lacks it, within the entry', () => {
    const text = GOOD.replace('        path: results/metrics.json\n', '');
    const issues = validateManifest(text, schema);
    expect(issues.map((i) => i.message)).toEqual(["Missing required property 'path'."]);
    // The first line of the artifact entry (the `- id: acc` line is line 6, zero-based 5; its map starts there).
    expect(issues[0]?.start.line).toBe(6);
  });

  it('lists the allowed kinds when the kind is wrong, on the value', () => {
    const text = GOOD.replace('kind: value', 'kind: image');
    const issues = validateManifest(text, schema);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toContain('one of');
    expect(issues[0]?.message).toContain('figure');
    expect(issues[0]?.message).toContain("'image'");
    expect(issues[0]?.start.line).toBe(7);
    expect(text.split('\n')[7]?.slice(issues[0]?.start.character, issues[0]?.end.character)).toBe(
      'image',
    );
  });

  it('asks for script or run, and for artifacts or values', () => {
    expect(messages('version: 1\nproducers:\n  - id: p\n')).toEqual([
      '2:Needs one of: script, run.',
      '2:Needs one of: artifacts, values.',
    ]);
  });

  it('requires version and producers', () => {
    expect(messages('project: x\n').sort()).toEqual([
      "0:Missing required property 'producers'.",
      "0:Missing required property 'version'.",
    ]);
    expect(messages('version: 3\nproducers: []\n')[0]).toContain('one of 1, 2');
  });

  it('rejects an id with a space, and marks an unknown property in a tests entry on its key', () => {
    const text = `version: 1
producers:
  - id: not valid
    script: s.py
    artifacts:
      - {id: a, kind: figure, path: f.pdf}
    tests:
      - {idea: idea-foo-abcdef, version: 1, extra: 2}
`;
    const issues = validateManifest(text, schema);
    expect(issues.map((i) => i.message)).toEqual([
      "'id' 'not valid' does not match ^[A-Za-z0-9_]+$.",
      "Unknown property 'extra'.",
    ]);
    const extra = issues[1];
    expect(
      text.split('\n')[extra?.start.line ?? 0]?.slice(extra?.start.character, extra?.end.character),
    ).toBe('extra');
  });

  it('reports a wrong type with what was found', () => {
    expect(messages('version: 1\nproducers: nope\n')).toEqual([
      "1:'producers' must be a list (found 'nope').",
    ]);
  });

  it('reports YAML syntax errors and stops there', () => {
    const issues = validateManifest('version: 1\nproducers:\n  - id: a\n   bad: [\n', schema);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.code === 'yaml-syntax')).toBe(true);
  });

  it('handles an empty file, a list at the top level and CRLF line endings', () => {
    expect(messages('')).not.toEqual([]);
    expect(messages('- a\n- b\n')[0]).toContain('must be a map');
    const crlf = GOOD.replace('kind: value', 'kind: image').replaceAll('\n', '\r\n');
    const issues = validateManifest(crlf, schema);
    expect(issues[0]?.start.line).toBe(7);
    expect(crlf.split('\r\n')[7]?.slice(issues[0]?.start.character, issues[0]?.end.character)).toBe(
      'image',
    );
  });

  it('accepts more than 100 tests entries as an error', () => {
    const tests = Array.from({ length: 101 }, (_, i) => `      - {idea: i${i}, version: 1}`).join(
      '\n',
    );
    const text = `version: 1\nproducers:\n  - id: p\n    script: s.py\n    artifacts: [{id: a, kind: figure, path: f.pdf}]\n    tests:\n${tests}\n`;
    expect(messages(text).some((m) => m.includes('more than 100'))).toBe(true);
  });
});
