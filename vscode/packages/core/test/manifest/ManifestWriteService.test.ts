import { readdir, readFile, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '@acadus/test-fixtures';
import { useTempProjects } from '../../src/testing/vitest';
import { NodeFileSystem } from '../../src/node';
import { ManifestWriteServiceKey } from '../../src/contracts/services';
import type { ArtifactDecl } from '../../src/model/provenance';
import {
  ArtifactManifestParser,
  loadYaml,
  ManifestUnreadableError,
  parseManifestYaml,
  type YamlValue,
} from '../../src/manifest';
import { provenanceProject } from '../support/projects';
import { only } from './helpers';

/** Ported from `ManifestWriteServiceTest.kt` and the write half of `ManifestV2Test.kt`. */

const MANIFEST = '.acadus/manifest.yaml';
const newFigure: ArtifactDecl = { id: 'fig_new', kind: 'figure', path: 'figures/new.png' };

/** A project on disk (real atomic writes and mtimes) with the C2 services. */
async function diskProject(manifest: string | null) {
  const projects = tempProjects;
  const temp = await projects.create(undefined, {
    files: manifest === null ? {} : { [MANIFEST]: manifest },
  });
  const fs = new NodeFileSystem();
  const project = provenanceProject({}, { root: temp.dir, platform: { fs } });
  return {
    temp,
    project,
    writer: project.workspace.get(ManifestWriteServiceKey),
    file: temp.resolve(MANIFEST),
  };
}

const tempProjects = useTempProjects();

describe('ManifestWriteServiceTest', () => {
  it('testInvalidYamlIsLeftUntouched', async () => {
    const original = 'version: 1\nproducers:\n  - id: train\n    script: [unclosed\n';
    const { writer, file } = await diskProject(original);
    const before = await stat(file);
    await new Promise((resolve) => setTimeout(resolve, 20));

    await expect(
      writer.declareArtifact({
        script: 'scripts/train.py',
        producerId: 'train',
        artifact: newFigure,
      }),
    ).rejects.toThrow(ManifestUnreadableError);
    await expect(
      writer.declareArtifact({
        script: 'scripts/train.py',
        producerId: 'train',
        artifact: newFigure,
      }),
    ).rejects.toThrow(/^manifest\.yaml is not valid YAML, so it was left unchanged: /);

    expect(await readFile(file, 'utf8')).toBe(original);
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
  });

  it('testNonMappingManifestIsLeftUntouched', async () => {
    const original = '- just\n- a list\n';
    const { writer, file } = await diskProject(original);
    await expect(
      writer.declareArtifact({
        script: 'scripts/train.py',
        producerId: 'train',
        artifact: newFigure,
      }),
    ).rejects.toThrow(
      "manifest.yaml must be a YAML mapping with a 'producers' list, so it was left unchanged.",
    );
    expect(await readFile(file, 'utf8')).toBe(original);
  });

  it('testProducersThatIsNotAListIsLeftUntouched', async () => {
    const original = 'version: 1\nproducers: oops\n';
    const { writer, file } = await diskProject(original);
    await expect(
      writer.declareArtifact({
        script: 'scripts/train.py',
        producerId: 'train',
        artifact: newFigure,
      }),
    ).rejects.toThrow(
      "'producers' in the manifest must be a list, so the manifest was left unchanged.",
    );
    expect(await readFile(file, 'utf8')).toBe(original);
  });

  it('testValidManifestKeepsExistingEntriesAndUnknownKeys', async () => {
    const { writer, file } = await diskProject(
      [
        'version: 1',
        'owner: lab-a',
        'producers:',
        '  - id: train',
        '    script: scripts/train.py',
        '    interpreter: /opt/venv/bin/python',
        '    artifacts:',
        '      - id: fig_loss',
        '        kind: figure',
        '        path: figures/loss.png',
        '',
      ].join('\n'),
    );

    const outcome = await writer.declareArtifact({
      script: 'scripts/train.py',
      producerId: 'train',
      artifact: newFigure,
    });

    expect(outcome.created).toBe(false);
    const doc = loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>;
    expect(doc.get('owner')).toBe('lab-a');
    const train = (doc.get('producers') as Map<string, YamlValue>[])[0]!;
    expect(train.get('interpreter')).toBe('/opt/venv/bin/python');
    expect((train.get('artifacts') as Map<string, YamlValue>[]).map((a) => a.get('id'))).toEqual([
      'fig_loss',
      'fig_new',
    ]);
  });
});

describe('ManifestV2Test: rewrites keep what the writer does not know', () => {
  it('testDeclaringAnArtifactKeepsEveryVersionTwoKey', async () => {
    const text = [
      'version: 2',
      'project: my-paper',
      'future_top_level: {a: 1}',
      'producers:',
      '  - id: train',
      '    run: {kind: python, script: scripts/train.py, interpreter: .venv/bin/python}',
      '    params:',
      '      lr: {default: 0.1, description: learning rate}',
      '    params_style: both',
      '    target: cluster',
      '    future_producer_key: [x, y]',
      '    artifacts:',
      '      - {id: acc, kind: value, path: out/m.json, selector: "$.acc"}',
      '  - id: prep',
      '    run: {kind: command, shell: "make data"}',
      '    artifacts: [{id: d, kind: figure, path: out/d.png}]',
      '',
    ].join('\n');
    const { writer, file } = await diskProject(text);

    await writer.declareArtifact({
      script: '',
      producerId: 'train',
      artifact: { id: 'f1', kind: 'value', path: 'out/m.json', selector: '$.f1', format: '.3f' },
    });

    const written = await readFile(file, 'utf8');
    const doc = loadYaml(written) as Map<string, YamlValue>;
    expect(doc.get('version')).toBe(2);
    expect(doc.get('project')).toBe('my-paper');
    expect(doc.get('future_top_level')).toEqual(new Map([['a', 1]]));
    const [train, prep] = doc.get('producers') as Map<string, YamlValue>[];
    expect(train!.get('run')).toEqual(
      new Map<string, YamlValue>([
        ['kind', 'python'],
        ['script', 'scripts/train.py'],
        ['interpreter', '.venv/bin/python'],
      ]),
    );
    expect(train!.get('params_style')).toBe('both');
    expect(train!.get('target')).toBe('cluster');
    expect(train!.get('future_producer_key')).toEqual(['x', 'y']);
    expect(train!.has('script')).toBe(false); // no script shorthand was added next to run
    expect((train!.get('artifacts') as Map<string, YamlValue>[]).map((a) => a.get('id'))).toEqual([
      'acc',
      'f1',
    ]);
    expect(prep!.get('run')).toEqual(
      new Map<string, YamlValue>([
        ['kind', 'command'],
        ['shell', 'make data'],
      ]),
    );
    // What the file did not change is still there as written, flow maps and all.
    expect(written).toContain(
      'run: {kind: python, script: scripts/train.py, interpreter: .venv/bin/python}',
    );
    expect(written).toContain('future_producer_key: [x, y]');
    expect(written).toContain('artifacts: [{id: d, kind: figure, path: out/d.png}]');
  });

  it('testRegisteringAProducerIntoAVersionTwoManifestKeepsItsVersion', async () => {
    const { writer, file } = await diskProject(
      [
        'version: 2',
        'producers:',
        '  - id: prep',
        '    run: {kind: command, argv: [make]}',
        '    artifacts: [{id: d, kind: figure, path: out/d.png}]',
        '',
      ].join('\n'),
    );
    await writer.registerProducer({
      id: 'train',
      script: 'scripts/train.py',
      interpreter: 'project',
      inputs: [],
      artifacts: [{ id: 'a', kind: 'figure', path: 'out/a.png' }],
      args: [],
      env: {},
      tests: [],
    });
    const doc = loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>;
    expect(doc.get('version')).toBe(2);
    const producers = doc.get('producers') as Map<string, YamlValue>[];
    expect(producers.map((p) => p.get('id'))).toEqual(['prep', 'train']);
    expect(producers[1]!.get('script')).toBe('scripts/train.py');
    expect(producers[0]!.get('run')).toEqual(
      new Map<string, YamlValue>([
        ['kind', 'command'],
        ['argv', ['make']],
      ]),
    );
  });
});

describe('declareArtifact (PRV-10)', () => {
  it('creates a missing manifest with version 1, the producer from the script stem and its artifact', async () => {
    const { writer, file, temp } = await diskProject(null);
    const outcome = await writer.declareArtifact({
      script: 'scripts/eval.py',
      artifact: {
        id: 'acc',
        kind: 'value',
        path: 'results/m.json',
        selector: '$.acc',
        format: '.2%',
      },
      extraInputs: ['data/in.csv'],
    });
    expect(outcome).toEqual({ producerId: 'eval', artifactId: 'acc', created: true, problems: [] });
    expect(await readFile(file, 'utf8')).toBe(
      [
        'version: 1',
        'producers:',
        '  - id: eval',
        '    script: scripts/eval.py',
        '    inputs:',
        '      - data/in.csv',
        '    artifacts:',
        '      - id: acc',
        '        kind: value',
        '        path: results/m.json',
        '        selector: $.acc',
        '        format: .2%',
        '',
      ].join('\n'),
    );
    expect(await readdir(path.join(temp.dir, '.acadus'))).toEqual(['graph.json', 'manifest.yaml']);
  });

  it('declaring acc twice yields acc then acc_2 with the note', async () => {
    const { writer } = await diskProject(null);
    const base = {
      script: 'scripts/eval.py',
      producerId: 'eval',
      artifact: {
        id: 'acc',
        kind: 'value',
        path: 'results/m.json',
        selector: '$.acc',
      } as ArtifactDecl,
    };
    expect((await writer.declareArtifact(base)).artifactId).toBe('acc');
    const second = await writer.declareArtifact(base);
    expect(second).toEqual({
      producerId: 'eval',
      artifactId: 'acc_2',
      created: false,
      problems: ["Artifact id 'acc' already exists in producer 'eval'; using 'acc_2'"],
    });
    expect((await writer.declareArtifact(base)).artifactId).toBe('acc_3');
  });

  it('makes the id unique across the whole manifest, not only the producer', async () => {
    const { writer } = await diskProject(
      'version: 1\nproducers:\n  - {id: a, script: a.py, artifacts: [{id: x, kind: figure, path: x.png}]}\n',
    );
    const outcome = await writer.declareArtifact({
      script: 'b.py',
      artifact: { id: 'x', kind: 'figure', path: 'y.png' },
    });
    expect(outcome.artifactId).toBe('x_2');
    expect(outcome.created).toBe(true);
  });

  it('keeps the other keys of an existing producer', async () => {
    const { writer, file } = await diskProject(
      [
        'version: 1',
        'producers:',
        '  - id: train',
        '    script: scripts/train.py',
        '    interpreter: python3',
        '    args: [--fast]',
        '    mystery: {k: v}',
        '    artifacts: []',
        '',
      ].join('\n'),
    );
    await writer.declareArtifact({ script: 'x', producerId: 'train', artifact: newFigure });
    const train = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    expect(train.get('interpreter')).toBe('python3');
    expect(train.get('args')).toEqual(['--fast']);
    expect(train.get('mystery')).toEqual(new Map([['k', 'v']]));
    expect((train.get('artifacts') as unknown[]).length).toBe(1);
  });

  it('rebuilds the graph so the next call sees the write, and raises graphRebuilt', async () => {
    const { writer, project } = await diskProject(null);
    await writer.declareArtifact({ script: 'scripts/eval.py', artifact: newFigure });
    expect(project.graph.graph().producers.map((p) => p.id)).toEqual(['eval']);
    expect(project.platform.events.names).toContain('graphRebuilt');
  });

  it('treats an artifacts value that is null like a missing list', async () => {
    const { writer, file } = await diskProject(
      'version: 1\nproducers:\n  - {id: p, script: p.py, artifacts: }\n',
    );
    await writer.declareArtifact({ script: 'p.py', producerId: 'p', artifact: newFigure });
    const p = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    expect((p.get('artifacts') as unknown[]).length).toBe(1);
  });

  it('refuses an artifacts value that is not a list', async () => {
    const original = 'version: 1\nproducers:\n  - {id: p, script: p.py, artifacts: nope}\n';
    const { writer, file } = await diskProject(original);
    await expect(
      writer.declareArtifact({ script: 'p.py', producerId: 'p', artifact: newFigure }),
    ).rejects.toThrow(
      "'artifacts' in the manifest must be a list, so the manifest was left unchanged.",
    );
    expect(await readFile(file, 'utf8')).toBe(original);
  });

  it('serialises concurrent writes so none is lost', async () => {
    const { writer, file } = await diskProject(null);
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        writer.declareArtifact({
          script: 'scripts/p.py',
          producerId: 'p',
          artifact: { id: `a${i}`, kind: 'figure', path: `f${i}.png` },
        }),
      ),
    );
    const p = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    expect((p.get('artifacts') as Map<string, YamlValue>[]).map((a) => a.get('id'))).toEqual(
      Array.from({ length: 8 }, (_, i) => `a${i}`),
    );
  });

  it('leaves no temporary file behind and replaces the file atomically', async () => {
    const { writer, temp } = await diskProject(null);
    await writer.declareArtifact({ script: 'scripts/p.py', artifact: newFigure });
    const names = await readdir(path.join(temp.dir, '.acadus'));
    expect(names.filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('takes a path with spaces and non-ASCII characters', async () => {
    const projects = tempProjects;
    const temp = await projects.create(undefined, { hostileName: true });
    const fs = new NodeFileSystem();
    const project = provenanceProject({}, { root: temp.dir, platform: { fs } });
    const writer = project.workspace.get(ManifestWriteServiceKey);
    await writer.declareArtifact({
      script: 'skripte/größe 1.py',
      artifact: { id: 'a', kind: 'figure', path: 'bilder/größe 1.png' },
    });
    const text = await readFile(temp.resolve(MANIFEST), 'utf8');
    expect(text).toContain('script: skripte/größe 1.py');
    expect(project.graph.graph().producers[0]!.id).toBe('größe 1');
  });
});

describe('registerProducer (PRV-11)', () => {
  const producer = (id: string, artifacts: ArtifactDecl[], extra = {}) => ({
    id,
    script: `scripts/${id}.py`,
    interpreter: 'project',
    inputs: [] as string[],
    artifacts,
    args: [],
    env: {},
    tests: [],
    ...extra,
  });

  it('creates the producer with the three artifacts in order', async () => {
    const { writer, file } = await diskProject(null);
    const outcome = await writer.registerProducer(
      producer('eval', [
        { id: 'a', kind: 'figure', path: 'a.png' },
        { id: 'b', kind: 'value', path: 'r.json', selector: '$.b' },
        { id: 'c', kind: 'value', path: 'r.json', selector: '$.c' },
      ]),
    );
    expect(outcome).toEqual({ producerId: 'eval', artifactId: 'a', created: true, problems: [] });
    const p = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    expect((p.get('artifacts') as Map<string, YamlValue>[]).map((a) => a.get('id'))).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(p.has('interpreter')).toBe(false);
    expect(p.has('inputs')).toBe(false);
  });

  it('writes the interpreter only when it is not project and the inputs only when there are some', async () => {
    const { writer, file } = await diskProject(null);
    await writer.registerProducer(
      producer('eval', [{ id: 'a', kind: 'figure', path: 'a.png' }], {
        interpreter: 'python3',
        inputs: ['d.csv'],
      }),
    );
    const p = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    expect(p.get('interpreter')).toBe('python3');
    expect(p.get('inputs')).toEqual(['d.csv']);
  });

  it('registering again with an overlapping id yields id_2 and reports the artifact id as given', async () => {
    const { writer, file } = await diskProject(null);
    await writer.registerProducer(producer('eval', [{ id: 'a', kind: 'figure', path: 'a.png' }]));
    const outcome = await writer.registerProducer(
      producer('eval', [
        { id: 'a', kind: 'figure', path: 'a2.png' },
        { id: 'z', kind: 'figure', path: 'z.png' },
      ]),
    );
    expect(outcome.created).toBe(false);
    expect(outcome.artifactId).toBe('a');
    expect(outcome.problems).toEqual([
      "Artifact id 'a' already exists in producer 'eval'; using 'a_2'",
    ]);
    const p = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    expect((p.get('artifacts') as Map<string, YamlValue>[]).map((a) => a.get('id'))).toEqual([
      'a',
      'a_2',
      'z',
    ]);
  });

  it('does not make duplicates within one new producer unique, as the Kotlin writer does not', async () => {
    const { writer } = await diskProject(null);
    const outcome = await writer.registerProducer(
      producer('eval', [
        { id: 'a', kind: 'figure', path: 'a.png' },
        { id: 'a', kind: 'figure', path: 'b.png' },
      ]),
    );
    expect(outcome.problems).toEqual([]);
  });
});

describe('declareExperimentValue and repointArtifact (PRV-12)', () => {
  const run = { kind: 'command', argv: ['acadus-exp', 'x'] };
  const artifact: ArtifactDecl = {
    id: 'sweep_acc',
    kind: 'value',
    path: '.acadus/experiments/sweep/aggregate.json',
    selector: '$.by_id.a.acc.mean',
  };

  it('forces version 2, creates the producer with run, inputs and the artifact', async () => {
    const { writer, file } = await diskProject('version: 1\nproducers: []\n');
    const outcome = await writer.declareExperimentValue({
      producerId: 'sweep_summary',
      runBlock: run,
      inputs: ['a.yaml'],
      artifact,
    });
    expect(outcome).toEqual({
      producerId: 'sweep_summary',
      artifactId: 'sweep_acc',
      created: true,
      problems: [],
    });
    const doc = loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>;
    expect(doc.get('version')).toBe(2);
    const p = only(doc.get('producers') as Map<string, YamlValue>[]);
    expect(p.get('run')).toEqual(
      new Map<string, YamlValue>([
        ['kind', 'command'],
        ['argv', ['acadus-exp', 'x']],
      ]),
    );
    expect(p.get('inputs')).toEqual(['a.yaml']);
  });

  it('calling it twice with the same path and selector writes once', async () => {
    const { writer, file } = await diskProject('version: 1\nproducers: []\n');
    const request = { producerId: 'sweep_summary', runBlock: run, inputs: [], artifact };
    await writer.declareExperimentValue(request);
    const after = await readFile(file, 'utf8');
    const before = await stat(file);
    await utimes(file, new Date(1_000), new Date(1_000));
    const again = await writer.declareExperimentValue({
      ...request,
      artifact: { ...artifact, id: 'other' },
    });
    expect(again).toEqual({
      producerId: 'sweep_summary',
      artifactId: 'sweep_acc',
      created: false,
      problems: [],
    });
    expect(await readFile(file, 'utf8')).toBe(after);
    expect((await stat(file)).mtimeMs).toBe(1_000);
    expect(before.size).toBeGreaterThan(0);
  });

  it('adds a different artifact to the existing producer', async () => {
    const { writer, file } = await diskProject('version: 1\nproducers: []\n');
    const request = { producerId: 'sweep_summary', runBlock: run, inputs: [], artifact };
    await writer.declareExperimentValue(request);
    const second = await writer.declareExperimentValue({
      ...request,
      artifact: { ...artifact, id: 'sweep_std', selector: '$.by_id.a.acc.std' },
    });
    expect(second.created).toBe(false);
    expect(second.artifactId).toBe('sweep_std');
    const p = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    expect((p.get('artifacts') as unknown[]).length).toBe(2);
  });

  it('raises a version 1 manifest to version 2 on the first write and keeps a trailing comment on it', async () => {
    const { writer, file } = await diskProject('version: 1 # the format\nproducers: []\n');
    await writer.declareExperimentValue({ producerId: 'p', runBlock: run, inputs: [], artifact });
    expect((await readFile(file, 'utf8')).split('\n')[0]).toBe('version: 2 # the format');
  });

  it('repointArtifact sets path and selector on every artifact with that id and reports whether any matched', async () => {
    const { writer, file } = await diskProject(
      [
        'version: 1',
        'producers:',
        '  - id: a',
        '    script: a.py',
        '    artifacts:',
        '      - {id: x, kind: value, path: old.json, selector: "$.old"}',
        '  - id: b',
        '    script: b.py',
        '    artifacts:',
        '      - id: x',
        '        kind: value',
        '        path: older.json # keep this comment',
        '',
      ].join('\n'),
    );
    expect(await writer.repointArtifact('x', 'new.json', '$.new')).toBe(true);
    const text = await readFile(file, 'utf8');
    const doc = loadYaml(text) as Map<string, YamlValue>;
    const paths = (doc.get('producers') as Map<string, YamlValue>[]).map((p) =>
      (p.get('artifacts') as Map<string, YamlValue>[])[0]!.get('path'),
    );
    expect(paths).toEqual(['new.json', 'new.json']);
    expect(text).toContain('# keep this comment');
    expect(await writer.repointArtifact('nope', 'z.json')).toBe(false);
  });

  it('repointArtifact leaves the selector alone when none is given and does not write for a missing id', async () => {
    const original =
      'version: 1\nproducers:\n  - {id: a, script: a.py, artifacts: [{id: x, kind: value, path: o.json, selector: "$.s"}]}\n';
    const { writer, file } = await diskProject(original);
    expect(await writer.repointArtifact('nope', 'z.json')).toBe(false);
    expect(await readFile(file, 'utf8')).toBe(original);
    await writer.repointArtifact('x', 'n.json');
    const a = only(
      (loadYaml(await readFile(file, 'utf8')) as Map<string, YamlValue>).get('producers') as Map<
        string,
        YamlValue
      >[],
    );
    const art = only(a.get('artifacts') as Map<string, YamlValue>[]);
    expect(art.get('selector')).toBe('$.s');
    expect(art.get('path')).toBe('n.json');
  });
});

describe('manifest write output format (PRV-14)', () => {
  const irisPath = fixturePath(
    'plugin-examples',
    'iris-classification',
    '.acadus',
    'manifest.yaml',
  );

  it('keeps comments, key order, blank lines, flow maps and quoting of the iris manifest', async () => {
    const original = await readFile(irisPath, 'utf8');
    const { writer, file } = await diskProject(original);

    await writer.declareArtifact({
      script: 'scripts/train.py',
      producerId: 'train',
      artifact: {
        id: 'auc',
        kind: 'value',
        path: 'results/metrics.json',
        selector: '$.auc',
        format: '.3f',
      },
    });

    const written = await readFile(file, 'utf8');
    // Everything of the original is still there, byte for byte, and the new entry is appended.
    expect(written.startsWith(original.trimEnd())).toBe(true);
    expect(written).toBe(
      `${original.trimEnd()}\n      - id: auc\n        kind: value\n        path: results/metrics.json\n        selector: $.auc\n        format: .3f\n`,
    );
  });

  it('writes a new producer after the commented ones without touching them', async () => {
    const original = await readFile(irisPath, 'utf8');
    const { writer, file } = await diskProject(original);
    await writer.declareArtifact({
      script: 'scripts/extra.py',
      artifact: { id: 'fig_extra', kind: 'figure', path: 'figures/extra.pdf' },
    });
    const written = await readFile(file, 'utf8');
    expect(written.startsWith(original.trimEnd())).toBe(true);
    expect(
      written.endsWith(
        '  - id: extra\n    script: scripts/extra.py\n    artifacts:\n      - id: fig_extra\n        kind: figure\n        path: figures/extra.pdf\n',
      ),
    ).toBe(true);
  });

  it('parses to the same structure plus the new artifact, by the parser of the plugin', async () => {
    const original = await readFile(irisPath, 'utf8');
    const before = parseManifestYaml(original, 'm.yaml');
    const { writer, file } = await diskProject(original);
    await writer.declareArtifact({
      script: 'scripts/train.py',
      producerId: 'train',
      artifact: { id: 'auc', kind: 'value', path: 'results/metrics.json', selector: '$.auc' },
    });
    const after = parseManifestYaml(await readFile(file, 'utf8'), 'm.yaml');
    expect(after.problems).toEqual(before.problems);
    const expected = structuredClone(before.producers);
    expected[1]!.artifacts.push({
      id: 'auc',
      kind: 'value',
      path: 'results/metrics.json',
      selector: '$.auc',
    });
    expect(after.producers).toEqual(expected);
  });

  it('round-trips every example manifest without change when nothing is added', async () => {
    for (const name of ['iris-classification', 'acadus-demo-latex']) {
      const original = await readFile(
        fixturePath('plugin-examples', name, '.acadus', 'manifest.yaml'),
        'utf8',
      );
      const { writer, file } = await diskProject(original);
      // A repoint that matches nothing writes nothing; one that matches rewrites the file from the document.
      expect(await writer.repointArtifact('acc', 'results/metrics.json', '$.accuracy')).toBe(true);
      expect(await readFile(file, 'utf8')).toBe(original);
    }
  });

  it('keeps the layout of a manifest written by the Kotlin plugin: sequences at the key, two-space maps', async () => {
    const kotlinStyle = [
      'version: 1',
      'owner: lab-a',
      'producers:',
      '- id: train',
      '  script: scripts/train.py',
      '  artifacts:',
      '  - id: fig',
      '    kind: figure',
      '    path: figures/fig.png',
      '',
    ].join('\n');
    const { writer, file } = await diskProject(kotlinStyle);
    await writer.declareArtifact({ script: 'x', producerId: 'train', artifact: newFigure });
    expect(await readFile(file, 'utf8')).toBe(
      kotlinStyle +
        ['  - id: fig_new', '    kind: figure', '    path: figures/new.png', ''].join('\n'),
    );
  });

  it('keeps a four-space layout', async () => {
    const wide =
      'version: 1\nproducers:\n    - id: train\n      script: scripts/train.py\n      artifacts: []\n';
    const { writer, file } = await diskProject(wide);
    await writer.declareArtifact({ script: 'x', producerId: 'train', artifact: newFigure });
    const text = await readFile(file, 'utf8');
    expect(text).toContain('    - id: train\n      script: scripts/train.py\n');
    expect(text).toContain('          - id: fig_new\n');
  });

  it('keeps CRLF line endings and a byte order mark', async () => {
    const original =
      '\uFEFFversion: 1\r\nproducers:\r\n  - id: train\r\n    script: scripts/train.py\r\n    artifacts: []\r\n';
    const { writer, file } = await diskProject(original);
    await writer.declareArtifact({ script: 'x', producerId: 'train', artifact: newFigure });
    const bytes = await readFile(file);
    const text = bytes.toString('utf8');
    expect(text.startsWith('\uFEFFversion: 1\r\n')).toBe(true);
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    expect(parseManifestYaml(text.slice(1), 'm').producers[0]!.artifacts).toHaveLength(1);
  });

  it('starts the scaffold skeleton (producers with only comments below it) and keeps the example comments', async () => {
    const skeleton = [
      'version: 1',
      'producers:',
      '  # Example producer, remove or replace with your own scripts.',
      '  # - id: train',
      '  #   script: scripts/train.py',
      '  #   artifacts:',
      '  #     - id: fig_loss',
      '',
    ].join('\n');
    const { writer, file } = await diskProject(skeleton);
    await writer.declareArtifact({
      script: 'scripts/train.py',
      artifact: { id: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
    });
    const text = await readFile(file, 'utf8');
    expect(text).toContain('# Example producer, remove or replace with your own scripts.');
    expect(text).toContain('#     - id: fig_loss');
    const result = parseManifestYaml(text, 'm');
    expect(result.problems).toEqual([]);
    expect(result.producers.map((p) => p.id)).toEqual(['train']);
  });

  it('starts a comment-only file, and a blank one, keeping the comments', async () => {
    const { writer, file } = await diskProject('# my notes\n# more notes\n');
    await writer.declareArtifact({ script: 'scripts/t.py', artifact: newFigure });
    const text = await readFile(file, 'utf8');
    expect(text.startsWith('# my notes\n# more notes\n')).toBe(true);
    expect(parseManifestYaml(text, 'm').producers.map((p) => p.id)).toEqual(['t']);

    const blank = await diskProject('   \n');
    await blank.writer.declareArtifact({ script: 'scripts/t.py', artifact: newFigure });
    expect(
      parseManifestYaml(await readFile(blank.file, 'utf8'), 'm').producers.map((p) => p.id),
    ).toEqual(['t']);
  });

  it('opens a flow list of maps and keeps a flow list of strings', async () => {
    const { writer, file } = await diskProject(
      'version: 1\nproducers:\n  - id: p\n    script: p.py\n    inputs: [a.csv, b.csv]\n    artifacts: [{id: d, kind: figure, path: d.png}]\n',
    );
    await writer.declareArtifact({ script: 'p.py', producerId: 'p', artifact: newFigure });
    const text = await readFile(file, 'utf8');
    expect(text).toContain('inputs: [a.csv, b.csv]');
    expect(text).toContain(
      '    artifacts:\n      - id: d\n        kind: figure\n        path: d.png\n      - id: fig_new\n',
    );
  });

  it('quotes strings that would read as another type, and not the ones that would not', async () => {
    const { writer, file } = await diskProject(null);
    await writer.declareArtifact({
      script: 'scripts/p.py',
      producerId: 'p',
      artifact: { id: 'a', kind: 'value', path: 'r.json', selector: '$.a', format: '%d' },
    });
    await writer.declareArtifact({
      script: 'scripts/p.py',
      producerId: 'p',
      artifact: { id: 'b', kind: 'value', path: 'yes', selector: 'on', format: '1e3' },
    });
    const text = await readFile(file, 'utf8');
    const result = parseManifestYaml(text, 'm');
    expect(result.producers[0]!.artifacts.map((a) => [a.path, a.selector, a.format])).toEqual([
      ['r.json', '$.a', '%d'],
      ['yes', 'on', '1e3'],
    ]);
    expect(text).toContain('format: "%d"');
    expect(text).toContain('path: "yes"');
    expect(text).not.toContain('selector: $.a\n        format: ".');
  });

  it('does not fold a long path onto several lines', async () => {
    const { writer, file } = await diskProject(null);
    const longPath = `results/${'very-long-directory-name/'.repeat(8)}metrics.json`;
    await writer.declareArtifact({
      script: 'scripts/p.py',
      artifact: { id: 'a', kind: 'figure', path: longPath },
    });
    const text = await readFile(file, 'utf8');
    expect(text).toContain(`path: ${longPath}\n`);
  });

  it('writes the same structure an unusual manifest had: aliases, merge keys and tags are read, not lost in the structure', async () => {
    const original = [
      'version: 1',
      'defaults: &d {interpreter: python3}',
      'producers:',
      '  - <<: *d',
      '    id: train',
      '    script: scripts/train.py',
      '    artifacts: []',
      '',
    ].join('\n');
    const { writer, file } = await diskProject(original);
    await writer.declareArtifact({ script: 'x', producerId: 'train', artifact: newFigure });
    const text = await readFile(file, 'utf8');
    expect(text).toContain('defaults: &d {interpreter: python3}');
    expect(text).toContain('- <<: *d');
    const result = parseManifestYaml(text, 'm');
    expect(result.producers[0]!.interpreter).toBe('python3');
    expect(result.producers[0]!.artifacts).toHaveLength(1);
  });
});

describe('writes with fault injection (in memory)', () => {
  it('leaves no partial file when the write fails', async () => {
    const original = 'version: 1\nproducers: []\n';
    const project = provenanceProject({ [MANIFEST]: original });
    const writer = project.workspace.get(ManifestWriteServiceKey);
    project.platform.fs.failNext('rename');
    await expect(
      writer.declareArtifact({ script: 'scripts/p.py', artifact: newFigure }),
    ).rejects.toThrow();
    expect(await project.platform.fs.readText(project.workspace.resolve(MANIFEST))).toBe(original);
    expect(project.platform.events.names).not.toContain('graphRebuilt');
  });

  it('keeps the write when the rebuild afterwards fails, and logs it', async () => {
    const project = provenanceProject({ [MANIFEST]: 'version: 1\nproducers: []\n' });
    const writer = project.workspace.get(ManifestWriteServiceKey);
    const rebuild = project.graph.rebuild.bind(project.graph);
    project.graph.rebuild = () => Promise.reject(new Error('rebuild broke'));
    const outcome = await writer.declareArtifact({ script: 'scripts/p.py', artifact: newFigure });
    expect(outcome.created).toBe(true);
    expect(await project.platform.fs.readText(project.workspace.resolve(MANIFEST))).toContain(
      'fig_new',
    );
    project.graph.rebuild = rebuild;
  });

  it('reads the same manifest with the parser of the plugin as with the writer (version 1 and 2)', async () => {
    const project = provenanceProject({ [MANIFEST]: 'version: 1\nproducers: []\n' });
    const writer = project.workspace.get(ManifestWriteServiceKey);
    await writer.declareArtifact({ script: 'scripts/p.py', artifact: newFigure });
    const parser = new ArtifactManifestParser(project.platform.fs, project.workspace.root);
    expect((await parser.parseManifestFile()).producers.map((p) => p.id)).toEqual(['p']);
  });
});
