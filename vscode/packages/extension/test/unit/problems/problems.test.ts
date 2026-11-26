import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  indexManifest,
  locateInManifest,
  locateProblems,
} from '../../../src/problems/manifestLocator';
import { diagnosticsForProblems } from '../../../src/problems/problemEntries';

const MANIFEST = `version: 1
producers:
  - id: eda
    script: scripts/eda.py
    artifacts:
      - id: fig_pairplot
        kind: figure
        path: figures/p.pdf
      - kind: values
        path: results/eda.json
        prefix: eda_
        entries:
          n_samples: {selector: "$.n"}
          mean: {selector: "$.mean"}
  - id: train
    script: scripts/train.py
    artifacts:
      - id: acc
        kind: value
        selector: $.accuracy
  - script: scripts/orphan.py
`;

const at = (message: string) => locateProblems(MANIFEST, [{ message }])[0]?.line;

describe('locateProblems', () => {
  it('finds the line of the artifact a message names', () => {
    expect(at("Artifact 'acc' missing 'path'")).toBe(17);
    expect(at("Artifact 'fig_pairplot' has an unknown kind")).toBe(5);
  });

  it('finds artifacts of a values block by prefix and key', () => {
    expect(at("Artifact 'eda_mean' missing 'selector'")).toBe(13);
    expect(at("Artifact 'eda_n_samples' x")).toBe(12);
  });

  it('finds the line of the producer a message names, quoted or not at the start', () => {
    expect(at("Producer 'train' missing 'script'")).toBe(14);
    expect(at("'run' in producer 'eda' must be a map")).toBe(2);
    expect(at("Artifact in producer 'train' missing 'id'")).toBe(14);
  });

  it('finds a producer by its index in the list', () => {
    expect(at("Producer at index 2 missing 'id'")).toBe(20);
    expect(at('Producer at index 0 is not a map')).toBe(2);
    expect(at("Producer at index 9 missing 'id'")).toBe(0);
  });

  it('finds the first producer of a dependency cycle', () => {
    expect(
      at(
        "Producers train, eda depend on each other's outputs in a cycle, so Regenerate All Stale runs them in manifest order.",
      ),
    ).toBe(14);
  });

  it('puts a message that names nothing known on the first line', () => {
    expect(at('Unsupported manifest version: 3')).toBe(0);
    expect(at("Producer 'nope' missing 'script'")).toBe(0);
    expect(at('')).toBe(0);
  });

  it('uses the line of the syntax error for a manifest that does not parse', () => {
    const broken = 'version: 1\nproducers:\n  - id: a\n   script: x\n  - id: [unclosed\n';
    const index = indexManifest(broken);
    expect(index.syntaxErrorLine).toBeGreaterThan(0);
    expect(locateInManifest(index, 'Failed to read manifest: whatever')).toBe(
      index.syntaxErrorLine,
    );
  });

  it('falls back to the position in the message when the text parses', () => {
    expect(
      locateInManifest(
        indexManifest('version: 1\n'),
        'Failed to read manifest: bad at line 4, column 2',
      ),
    ).toBe(3);
  });

  it('copes with empty text, a scalar document, a missing producers list and CRLF', () => {
    for (const text of ['', 'just text', 'version: 1\n', 'producers: 5\n']) {
      expect(() => locateProblems(text, [{ message: "Artifact 'x'" }])).not.toThrow();
      expect(at.call(null, '')).toBe(0);
    }
    const crlf = MANIFEST.replaceAll('\n', '\r\n');
    expect(locateProblems(crlf, [{ message: "Artifact 'acc' x" }])[0]?.line).toBe(17);
  });

  it('counts lines in text with unicode and astral characters before the target', () => {
    const text = 'version: 1\n# 論文 😀\nproducers:\n  - id: wide\n    script: s.py\n';
    expect(locateProblems(text, [{ message: "Producer 'wide' missing 'x'" }])[0]?.line).toBe(3);
  });
});

describe('diagnosticsForProblems', () => {
  const root = path.resolve('/work/project');
  const manifest = path.join(root, '.acadus', 'manifest.yaml');
  const read = (files: Record<string, string>) => (file: string) => Promise.resolve(files[file]);

  it('puts manifest problems on their lines, with and without a path', async () => {
    const result = await diagnosticsForProblems(
      root,
      manifest,
      [
        { message: "Artifact 'acc' missing 'path'" },
        { message: "Producer 'train' missing 'script'", path: manifest },
        { message: "Producer 'eda' x", path: '.acadus/manifest.yaml' },
      ],
      read({ [manifest]: MANIFEST }),
    );
    expect([...result.keys()]).toEqual([manifest]);
    expect(result.get(manifest)?.map((p) => p.line)).toEqual([17, 14, 2]);
  });

  it('puts problems of other files on their first line, relative paths resolved against the project', async () => {
    const record = path.join(root, '.acadus', 'runs', 'r.json');
    const tex = path.join(root, 'paper', 'main.tex');
    const result = await diagnosticsForProblems(
      root,
      manifest,
      [
        { message: 'Failed to parse run record: x', path: record },
        { message: 'binding problem', path: 'paper/main.tex' },
      ],
      read({}),
    );
    expect(result.get(record)).toEqual([{ message: 'Failed to parse run record: x', line: 0 }]);
    expect(result.get(tex)).toEqual([{ message: 'binding problem', line: 0 }]);
  });

  it('shows the same message on the same line once, and goes to line 0 when the manifest cannot be read', async () => {
    const duplicates = await diagnosticsForProblems(
      root,
      manifest,
      [{ message: 'same' }, { message: 'same' }, { message: 'other' }],
      read({ [manifest]: MANIFEST }),
    );
    expect(duplicates.get(manifest)?.map((p) => p.message)).toEqual(['same', 'other']);
    const unreadable = await diagnosticsForProblems(
      root,
      manifest,
      [{ message: "Artifact 'acc' x" }],
      () => Promise.reject(new Error('gone')),
    );
    expect(unreadable.get(manifest)).toEqual([{ message: "Artifact 'acc' x", line: 0 }]);
  });

  it('is empty for no problems', async () => {
    expect((await diagnosticsForProblems(root, manifest, [], read({}))).size).toBe(0);
  });
});
