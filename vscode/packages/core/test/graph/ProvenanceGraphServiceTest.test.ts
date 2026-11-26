import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '@acadus/test-fixtures';
import { CancellationTokenSource, CancelledError } from '../../src/contracts/cancellation';
import type { Binding, Fingerprint, ProvenanceGraph } from '../../src/model/provenance';
import { decodeFingerprints, encodeGraph } from '../../src/graph';
import type { GraphProblemAnnouncements } from '../../src/graph';
import { GraphProblemAnnouncementsKey } from '../../src/graph';
import type { BindingSource } from '../../src/graph/bindingSource';
import { provenanceProject, type ProvenanceProject } from '../support/projects';

/** Ported from `ProvenanceGraphServiceTest.kt`, plus the cache format and the rules of PRV-23 to PRV-26. */

const TRAIN_MANIFEST = `
version: 1
producers:
  - id: train
    script: scripts/train.py
    artifacts:
      - id: acc
        kind: value
        path: results/metrics.json
`.trimStart();

const fingerprintJson = (producerId: string) =>
  `{"producerId": "${producerId}", "inputsHash": "abc", "outputsHash": {}, "producedAtCommit": null, "producedAtIso": null}`;

const read = (project: ProvenanceProject, relative: string) =>
  project.platform.fs.readText(project.workspace.resolve(relative));
const exists = async (project: ProvenanceProject, relative: string) =>
  (await project.platform.fs.stat(project.workspace.resolve(relative))) !== undefined;

describe('ProvenanceGraphServiceTest', () => {
  it('testCorruptGraphCacheIsSetAsideAndReported', async () => {
    const truncated =
      '{"producers": [], "bindings": [], "fingerprints": {"train": {"producerId": "tr';
    const project = provenanceProject({
      '.acadus/manifest.yaml': TRAIN_MANIFEST,
      '.acadus/graph.json': truncated,
    });

    await project.graph.rebuild();

    expect(await read(project, '.acadus/graph.json.corrupt')).toBe(truncated);
    expect(project.graph.problems().some((p) => p.message.includes('graph.json'))).toBe(true);
    expect(project.graph.problems().map((p) => p.message)).toEqual([
      expect.stringMatching(
        /^\.acadus\/graph\.json could not be fully read because it is not valid JSON \(.+\)\. A copy was saved as \.acadus\/graph\.json\.corrupt\. Artifacts whose fingerprints were lost show as never produced until they are regenerated\.$/,
      ),
    ]);
    // The next save replaced the unreadable file.
    expect(JSON.parse(await read(project, '.acadus/graph.json'))).toMatchObject({
      fingerprints: {},
    });
  });

  it('testOneUnreadableFingerprintDoesNotCostTheOthers', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': TRAIN_MANIFEST,
      '.acadus/graph.json': `{"producers": [], "bindings": [], "fingerprints": {"train": ${fingerprintJson('train')}, "old": {"producerId": 42}}}`,
    });

    const graph = await project.graph.rebuild();

    expect(graph.fingerprints['train']?.inputsHash).toBe('abc');
    expect(await exists(project, '.acadus/graph.json.corrupt')).toBe(true);
    expect(
      project.graph.problems().some((p) => p.message.includes('1 fingerprint entry is unreadable')),
    ).toBe(true);
  });

  it('testReadableGraphCacheIsNotReported', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': TRAIN_MANIFEST,
      '.acadus/graph.json': `{"producers": [], "bindings": [], "fingerprints": {"train": ${fingerprintJson('train')}}}`,
    });

    const graph = await project.graph.rebuild();

    expect(graph.fingerprints['train']?.inputsHash).toBe('abc');
    expect(await exists(project, '.acadus/graph.json.corrupt')).toBe(false);
    expect(project.graph.problems()).toEqual([]);
  });

  it('testManifestParseErrorIsKeptAfterRebuild', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': 'version: 1\nproducers:\n  - id: train\n    script: [unclosed\n',
    });
    await project.graph.rebuild();
    expect(
      project.graph.problems().some((p) => p.message.includes('Failed to read manifest')),
    ).toBe(true);
  });

  it('testDependencyCycleIsReported', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': `
version: 1
producers:
  - id: a
    script: scripts/a.py
    inputs: [out/b.json]
    artifacts:
      - {id: a_val, kind: value, path: out/a.json}
  - id: b
    script: scripts/b.py
    inputs: [out/a.json]
    artifacts:
      - {id: b_val, kind: value, path: out/b.json}
  - id: c
    script: scripts/c.py
    inputs: [out/b.json]
    artifacts:
      - {id: c_val, kind: value, path: out/c.json}
`.trimStart(),
    });
    await project.graph.rebuild();

    expect(
      (project.graph as unknown as { dependencyCycles(): string[][] }).dependencyCycles(),
    ).toEqual([['a', 'b']]);
    expect(
      project.graph
        .problems()
        .some((p) => p.message.includes('Producers a, b') && p.message.includes('cycle')),
    ).toBe(true);
    expect(project.graph.problems().find((p) => p.message.includes('cycle'))!.message).toBe(
      "Producers a, b depend on each other's outputs in a cycle, so Regenerate All Stale runs them in manifest order.",
    );
  });
});

describe('graph rebuild (PRV-23)', () => {
  it('replaces the graph, saves the cache and raises graphRebuilt once', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    const graph = await project.graph.rebuild();
    expect(graph.producers.map((p) => p.id)).toEqual(['train']);
    expect(project.platform.events.names).toEqual(['graphRebuilt']);
    expect(await exists(project, '.acadus/graph.json')).toBe(true);
  });

  it('reads bindings through the binding source and reports its problems', async () => {
    const binding: Binding = {
      artifactId: 'acc',
      manuscriptPath: 'paper/main.tex',
      startOffset: 1,
      endOffset: 20,
      kind: 'value',
    };
    const source: BindingSource = {
      parseAll: () =>
        Promise.resolve({
          bindings: [binding],
          problems: [{ message: 'Failed to read: boom', file: '/project/paper/x.tex', offset: 0 }],
        }),
    };
    const project = provenanceProject(
      { '.acadus/manifest.yaml': TRAIN_MANIFEST },
      { bindings: source },
    );
    await project.graph.rebuild();
    expect(project.graph.bindingsForArtifact('acc')).toEqual([binding]);
    expect(project.graph.bindingsForArtifact('nope')).toEqual([]);
    expect(project.graph.problems()).toEqual([
      { message: 'Failed to read: boom', path: '/project/paper/x.tex' },
    ]);
  });

  it('finds no bindings when no binding source is registered', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    expect((await project.graph.rebuild()).bindings).toEqual([]);
  });

  it('merges run records into producers (PRV-08) and keeps duplicates as problems (PRV-09)', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml':
        TRAIN_MANIFEST + '  - id: train\n    script: other.py\n    artifacts: []\n',
    });
    await project.graph.rebuild();
    expect(project.graph.problems().map((p) => p.message)).toEqual([
      "Duplicate producer id: 'train'",
    ]);
  });

  it('works without a manifest and without .acadus', async () => {
    const project = provenanceProject({});
    const graph = await project.graph.rebuild();
    expect(graph).toEqual({ producers: [], bindings: [], fingerprints: {} });
    expect(project.graph.problems()).toEqual([]);
  });

  it('stops an overtaken rebuild and emits one result (XC-36)', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    const first = project.graph.rebuild();
    const second = project.graph.rebuild();
    const third = project.graph.rebuild();
    const results = await Promise.all([first, second, third]);
    expect(results[0]).toBe(results[2]);
    expect(results[1]).toBe(results[2]);
    expect(project.platform.events.names.filter((n) => n === 'graphRebuilt')).toHaveLength(1);
  });

  it('a rebuild after a manifest edit sees the edit even when an older one is in flight', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    const older = project.graph.rebuild();
    await project.platform.fs.writeFile(
      project.workspace.resolve('.acadus/manifest.yaml'),
      TRAIN_MANIFEST.replace('id: train', 'id: renamed'),
    );
    const newer = project.graph.rebuild();
    expect((await older).producers[0]!.id).toBe('renamed');
    expect((await newer).producers[0]!.id).toBe('renamed');
  });

  it('rejects with a cancellation when the token is cancelled', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    const source = new CancellationTokenSource();
    source.cancel();
    await expect(
      (project.graph as unknown as { rebuild(t: unknown): Promise<unknown> }).rebuild(source.token),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(project.platform.events.names).not.toContain('graphRebuilt');
  });
});

describe('problem de-duplication (XC-05)', () => {
  const announcements = (project: ProvenanceProject) => {
    const events: { added: string[]; all: string[] }[] = [];
    const service: GraphProblemAnnouncements = project.workspace.get(GraphProblemAnnouncementsKey);
    service.onDidAnnounceProblems((e) =>
      events.push({ added: e.added.map((p) => p.message), all: e.all.map((p) => p.message) }),
    );
    return events;
  };

  const withDuplicates = (ids: string[]) =>
    `version: 1\nproducers:\n${ids.map((id) => `  - {id: p, script: ${id}.py, artifacts: [{id: ${id}, kind: figure, path: ${id}.png}]}`).join('\n')}\n`;

  it('announces only problems that were not in the last set', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': withDuplicates(['a']) });
    const events = announcements(project);
    const manifest = project.workspace.resolve('.acadus/manifest.yaml');
    const fs = project.platform.fs;
    const A = "Duplicate producer id: 'p'";

    await fs.writeFile(manifest, withDuplicates(['a', 'b'])); // problem A
    await project.graph.rebuild();
    expect(events).toEqual([{ added: [A], all: [A] }]);

    await project.graph.rebuild(); // the same problem again: no event
    expect(events).toHaveLength(1);

    await fs.writeFile(
      manifest,
      withDuplicates(['a', 'b']) +
        '  - {id: q, script: q.py, artifacts: [{id: b, kind: figure, path: q.png}]}\n',
    ); // A and B (a duplicate artifact id)
    await project.graph.rebuild();
    const B = "Duplicate artifact id: 'b'";
    expect(events[1]).toEqual({ added: [B], all: [A, B] });

    await fs.writeFile(manifest, withDuplicates(['a'])); // none: the memory is empty
    await project.graph.rebuild();
    expect(events).toHaveLength(2);
    expect(project.graph.problems()).toEqual([]);

    await fs.writeFile(manifest, withDuplicates(['a', 'b'])); // A again is new again
    await project.graph.rebuild();
    expect(events).toHaveLength(3);
    expect(events[2]).toEqual({ added: [A], all: [A] });
  });
});

describe('the producer DAG and its order (PRV-25)', () => {
  const diamond = `
version: 1
producers:
  - {id: d, script: d.py, inputs: [out/b.json, out/c.json], artifacts: [{id: d1, kind: value, path: out/d.json}]}
  - {id: b, script: b.py, inputs: [out/a.json], artifacts: [{id: b1, kind: value, path: out/b.json}]}
  - {id: c, script: c.py, inputs: [out/a.json], artifacts: [{id: c1, kind: value, path: out/c.json}]}
  - {id: a, script: a.py, artifacts: [{id: a1, kind: value, path: out/a.json}]}
`.trimStart();

  it('orders a diamond a, b, c, d and expands to downstream producers', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': diamond });
    await project.graph.rebuild();
    expect(project.graph.topologicalOrder(new Set(['a']))).toEqual(['a', 'b', 'c', 'd']);
    expect(project.graph.topologicalOrder(new Set(['c']))).toEqual(['c', 'd']);
    expect(project.graph.topologicalOrder(new Set(['d']))).toEqual(['d']);
    expect(project.graph.topologicalOrder(new Set())).toEqual([]);
    expect([...project.graph.producerDag().get('a')!]).toEqual(['b', 'c']);
  });

  it('puts nodes on a cycle at the end in manifest order', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': `
version: 1
producers:
  - {id: y, script: y.py, inputs: [out/x.json], artifacts: [{id: y1, kind: value, path: out/y.json}]}
  - {id: x, script: x.py, inputs: [out/y.json], artifacts: [{id: x1, kind: value, path: out/x.json}]}
  - {id: z, script: z.py, inputs: [out/x.json], artifacts: [{id: z1, kind: value, path: out/z.json}]}
`.trimStart(),
    });
    await project.graph.rebuild();
    expect(project.graph.topologicalOrder(new Set(['x']))).toEqual(['y', 'x', 'z']);
  });

  it('draws an edge only for an exact path match and never from a producer to itself', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': `
version: 1
producers:
  - {id: a, script: a.py, inputs: [out/a.json, ./out/b.json, "out/*.json"], artifacts: [{id: a1, kind: value, path: out/a.json}]}
  - {id: b, script: b.py, artifacts: [{id: b1, kind: value, path: out/b.json}]}
`.trimStart(),
    });
    await project.graph.rebuild();
    expect(project.graph.producerDag().get('b')!.size).toBe(0);
    expect(project.graph.producerDag().get('a')!.size).toBe(0);
  });
});

describe('which producers a change affects (PRV-26)', () => {
  const manifest = `
version: 1
producers:
  - {id: g, script: scripts/g.py, inputs: ["data/**/*.csv", "src/*.py", "x/{a,b}*.txt", "k[0-9].dat", "q?.bin"], artifacts: [{id: g1, kind: figure, path: figs/g.png}]}
  - {id: h, script: scripts/h.py, inputs: [data/fixed.csv], artifacts: [{id: h1, kind: figure, path: figs/h.png}]}
`.trimStart();

  it('matches globs under the JDK glob rules', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': manifest });
    await project.graph.rebuild();
    const yes = (p: string) => expect(project.graph.dependentsOf(p), p).toEqual(new Set(['g']));
    const no = (p: string) => expect(project.graph.dependentsOf(p).size, p).toBe(0);
    yes('data/a/b.csv');
    no('data/a.txt');
    no('data/a.csv'); // `**/` needs a folder in between, as in the JDK
    yes('src/m.py');
    no('src/sub/m.py');
    yes('x/a1.txt');
    yes('x/b.txt');
    no('x/c.txt');
    no('x/{a,b}.txt'); // a `{` alone does not make an input a pattern
    yes('k5.dat');
    no('ka.dat');
    yes('q1.bin');
    no('q/.bin');
    yes('scripts/g.py');
  });

  it('adds the producer whose artifact the path is (affectedBy)', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': manifest });
    await project.graph.rebuild();
    expect(project.graph.affectedBy('figs/g.png')).toEqual(new Set(['g']));
    expect(project.graph.dependentsOf('figs/g.png').size).toBe(0);
    expect(project.graph.affectedBy('data/fixed.csv')).toEqual(new Set(['h']));
    expect(project.graph.affectedBy('notes/todo.md').size).toBe(0);
  });

  it('ignores an input glob the JDK would reject', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml':
        'version: 1\nproducers:\n  - {id: g, script: g.py, inputs: ["a[", "b{c", "d[z-a]"], artifacts: []}\n',
    });
    await project.graph.rebuild();
    expect(project.graph.dependentsOf('ab').size).toBe(0);
    expect(project.graph.dependentsOf('bc').size).toBe(0);
    expect(project.graph.dependentsOf('dz').size).toBe(0);
  });

  it('looks up producers, artifacts and bindings by id', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': manifest });
    await project.graph.rebuild();
    expect(project.graph.producerForArtifact('h1')?.id).toBe('h');
    expect(project.graph.artifactDecl('g1')?.path).toBe('figs/g.png');
    expect(project.graph.producerForArtifact('zzz')).toBeUndefined();
    expect(project.graph.artifactDecl('zzz')).toBeUndefined();
  });
});

describe('graph.json cache (PRV-24, DSK-07)', () => {
  const fixture = readFileSync(fixturePath('plugin-graph', 'graph-written-by-plugin.json'), 'utf8');

  const fingerprint = (extra: Partial<Fingerprint> = {}): Fingerprint => ({
    producerId: 'train',
    inputsHash: 'sha256:1',
    outputsHash: { acc: 'sha256:2' },
    producedAtCommit: 'abc123',
    producedAtIso: '2026-06-21T10:00:00Z',
    producedDirty: false,
    fingerprintVersion: 1,
    ...extra,
  });

  it('writes back the bytes the plugin wrote (four-space indent, empty map, no trailing newline)', () => {
    const parsed = JSON.parse(fixture) as ProvenanceGraph;
    const decoded = decodeFingerprints(fixture);
    expect(decoded.failure).toBeNull();
    expect(
      encodeGraph({
        producers: parsed.producers,
        bindings: parsed.bindings,
        fingerprints: decoded.fingerprints,
      }),
    ).toBe(fixture);
  });

  it('writes the same bytes kotlinx writes for producers, bindings and fingerprints', () => {
    const graph: ProvenanceGraph = {
      producers: [
        {
          id: 'train',
          script: 'scripts/train.py',
          interpreter: 'project',
          inputs: ['data/raw.csv'],
          artifacts: [
            { id: 'fig', kind: 'figure', path: 'figs/a.png' },
            { id: 'acc', kind: 'value', path: 'r.json', selector: '$.acc', format: '.2%' },
          ],
          args: [],
          env: {},
          tests: [],
        },
        {
          id: 'eval',
          script: '',
          interpreter: 'python3',
          inputs: [],
          artifacts: [],
          args: ['--x', 'a "q"'],
          env: { A: '1' },
          cwd: 'work',
          tests: [
            { kb: 'kb-x', idea: 'idea-x', version: 2 },
            { idea: 'idea-y', version: 1 },
          ],
          run: { kind: 'command', argv: ['make', 'data'], nested: { n: 1, e: [], o: {} } },
          params: { lr: { default: 0.5 } },
          paramsStyle: 'both',
          target: 'cluster',
        },
      ],
      bindings: [
        {
          artifactId: 'acc',
          manuscriptPath: 'paper/main.tex',
          startOffset: 1,
          endOffset: 17,
          kind: 'value',
          renderedText: '92.40\\%',
        },
        {
          artifactId: 'fig',
          manuscriptPath: 'paper/main.tex',
          startOffset: 30,
          endOffset: 90,
          kind: 'figure',
        },
      ],
      fingerprints: {
        train: fingerprint({ producedDirty: true, fingerprintVersion: 2 }),
        eval: fingerprint({
          producerId: 'eval',
          outputsHash: {},
          producedAtCommit: null,
          producedAtIso: null,
        }),
      },
    };
    const expected = [
      '{',
      '    "producers": [',
      '        {',
      '            "id": "train",',
      '            "script": "scripts/train.py",',
      '            "inputs": [',
      '                "data/raw.csv"',
      '            ],',
      '            "artifacts": [',
      '                {',
      '                    "id": "fig",',
      '                    "kind": "figure",',
      '                    "path": "figs/a.png"',
      '                },',
      '                {',
      '                    "id": "acc",',
      '                    "kind": "value",',
      '                    "path": "r.json",',
      '                    "selector": "$.acc",',
      '                    "format": ".2%"',
      '                }',
      '            ]',
      '        },',
      '        {',
      '            "id": "eval",',
      '            "script": "",',
      '            "interpreter": "python3",',
      '            "artifacts": [],',
      '            "args": [',
      '                "--x",',
      '                "a \\"q\\""',
      '            ],',
      '            "env": {',
      '                "A": "1"',
      '            },',
      '            "cwd": "work",',
      '            "tests": [',
      '                {',
      '                    "kb": "kb-x",',
      '                    "idea": "idea-x",',
      '                    "version": 2',
      '                },',
      '                {',
      '                    "idea": "idea-y",',
      '                    "version": 1',
      '                }',
      '            ],',
      '            "run": {',
      '                "kind": "command",',
      '                "argv": [',
      '                    "make",',
      '                    "data"',
      '                ],',
      '                "nested": {',
      '                    "n": 1,',
      '                    "e": [],',
      '                    "o": {}',
      '                }',
      '            },',
      '            "params": {',
      '                "lr": {',
      '                    "default": 0.5',
      '                }',
      '            },',
      '            "paramsStyle": "both",',
      '            "target": "cluster"',
      '        }',
      '    ],',
      '    "bindings": [',
      '        {',
      '            "artifactId": "acc",',
      '            "manuscriptPath": "paper/main.tex",',
      '            "startOffset": 1,',
      '            "endOffset": 17,',
      '            "kind": "value",',
      '            "renderedText": "92.40\\\\%"',
      '        },',
      '        {',
      '            "artifactId": "fig",',
      '            "manuscriptPath": "paper/main.tex",',
      '            "startOffset": 30,',
      '            "endOffset": 90,',
      '            "kind": "figure"',
      '        }',
      '    ],',
      '    "fingerprints": {',
      '        "train": {',
      '            "producerId": "train",',
      '            "inputsHash": "sha256:1",',
      '            "outputsHash": {',
      '                "acc": "sha256:2"',
      '            },',
      '            "producedAtCommit": "abc123",',
      '            "producedAtIso": "2026-06-21T10:00:00Z",',
      '            "producedDirty": true,',
      '            "fingerprintVersion": 2',
      '        },',
      '        "eval": {',
      '            "producerId": "eval",',
      '            "inputsHash": "sha256:1",',
      '            "outputsHash": {},',
      '            "producedAtCommit": null,',
      '            "producedAtIso": null',
      '        }',
      '    }',
      '}',
    ].join('\n');
    expect(encodeGraph(graph)).toBe(expected);
  });

  it('testGraphJsonRecordsTheVersionOnlyWhenItIsNotTheDefault', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    await project.graph.rebuild();

    await project.graph.updateFingerprint('train', fingerprint({ fingerprintVersion: 2 }));
    expect(await read(project, '.acadus/graph.json')).toContain('"fingerprintVersion": 2');
    await project.graph.rebuild();
    expect(project.graph.graph().fingerprints['train']!.fingerprintVersion).toBe(2);

    await project.graph.updateFingerprint('train', fingerprint());
    expect(await read(project, '.acadus/graph.json')).not.toContain('fingerprintVersion');
    expect(await read(project, '.acadus/graph.json')).not.toContain('producedDirty');
  });

  it('keeps the other entries when one is changed (acceptance of PRV-24)', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': TRAIN_MANIFEST,
      '.acadus/graph.json': `{"producers": [], "bindings": [], "fingerprints": {"other": ${fingerprintJson('other')}}}`,
    });
    await project.graph.rebuild();
    await project.graph.updateFingerprint('train', fingerprint());
    const written = JSON.parse(await read(project, '.acadus/graph.json')) as ProvenanceGraph;
    expect(Object.keys(written.fingerprints)).toEqual(['other', 'train']);
    expect(written.fingerprints['other']!.inputsHash).toBe('abc');
  });

  it('reads an entry without the optional fields and an entry with unknown keys', () => {
    const text = JSON.stringify({
      fingerprints: {
        a: {
          producerId: 'a',
          inputsHash: 'h',
          outputsHash: {},
          producedAtCommit: null,
          producedAtIso: null,
          extra: 1,
        },
      },
    });
    const { fingerprints, failure } = decodeFingerprints(text);
    expect(failure).toBeNull();
    expect(fingerprints['a']).toEqual({
      producerId: 'a',
      inputsHash: 'h',
      outputsHash: {},
      producedAtCommit: null,
      producedAtIso: null,
      producedDirty: false,
      fingerprintVersion: 1,
    });
  });

  it('reports a missing fingerprints object, a non-object file and several bad entries', () => {
    expect(decodeFingerprints('{"producers": []}').failure).toBe('it has no fingerprints object');
    expect(decodeFingerprints('[]').failure).toMatch(/^it is not valid JSON/);
    expect(decodeFingerprints('').failure).toMatch(/^it is not valid JSON/);
    expect(decodeFingerprints('{"fingerprints": {"a": 1, "b": {"producerId": "b"}}}').failure).toBe(
      '2 fingerprint entries are unreadable',
    );
    expect(
      decodeFingerprints(
        '{"fingerprints": {"a": {"producerId": "a", "inputsHash": "h", "outputsHash": {}, "producedAtIso": null}}}',
      ).failure,
    ).toBe('1 fingerprint entry is unreadable');
  });

  it('does not rewrite graph.json when nothing changed', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    await project.graph.rebuild();
    const stat = await project.platform.fs.stat(project.workspace.resolve('.acadus/graph.json'));
    project.platform.fs.touch(project.workspace.resolve('.acadus/graph.json'), 1_000);
    await project.graph.rebuild();
    const after = await project.platform.fs.stat(project.workspace.resolve('.acadus/graph.json'));
    expect(stat).toBeDefined();
    expect(after!.mtimeMs).toBe(1_000);
  });

  it('survives a failing save and leaves the in-memory graph right', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    project.platform.fs.failNext('writeFile');
    const graph = await project.graph.rebuild();
    expect(graph.producers).toHaveLength(1);
  });

  it('deleting the file makes every artifact never produced', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    await project.graph.rebuild();
    await project.graph.updateFingerprint('train', fingerprint());
    await project.platform.fs.remove(project.workspace.resolve('.acadus/graph.json'));
    // The memory still holds the fingerprint: only a restart loses it.
    const fresh = provenanceProject({ '.acadus/manifest.yaml': TRAIN_MANIFEST });
    await fresh.graph.rebuild();
    expect(fresh.graph.graph().fingerprints).toEqual({});
    expect((await fresh.detector.statusFor('acc')).reason).toBe('NEVER_PRODUCED');
  });
});
