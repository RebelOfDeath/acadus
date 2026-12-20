/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- tool results are poked as JSON */
import { describe, expect, it } from 'vitest';
import { FileDocuments, NodeFileSystem } from '../../src/node';
import { ManifestOps } from '../../src/ops/ManifestOps';
import { ProvenanceGraphServiceKey } from '../../src/contracts';
import { useTempProjects } from '../../src/testing/vitest';
import { expectResultShape } from './resultShape';
import { opsProject } from './opsProject';

const SCRIPT = `import json
import matplotlib.pyplot as plt

plt.savefig("out/fig.png")
json.dump({"acc": 0.9}, open("out/metrics.json", "w"))
plt.savefig("out/fig.png")
`;

const MANIFEST = 'version: 1\nproducers: []\n';

function project(extra: Record<string, string> = {}) {
  return opsProject({
    '.acadus/manifest.yaml': MANIFEST,
    'scripts/train.py': SCRIPT,
    'scripts/empty.py': 'print("nothing written")\n',
    'notes.txt': 'text',
    ...extra,
  });
}

describe('ManifestOps (AGT-41)', () => {
  it('acadus_detect_artifacts suggests outputs deduplicated by path with 1-based lines', async () => {
    const p = project();
    const outcome = await p.call('acadus_detect_artifacts', { script: 'scripts/train.py' });
    expect(outcome.isError).toBe(false);
    expectResultShape('acadus_detect_artifacts', outcome.json);
    const found = outcome.json as { script: string; artifacts: any[] };
    expect(found.script).toBe('scripts/train.py');
    expect(found.artifacts.map((a) => a.path)).toEqual(['out/fig.png', 'out/metrics.json']);
    expect(found.artifacts[0]).toMatchObject({ suggestedId: 'fig_fig', kind: 'figure', line: 4 });
  });

  it('detect errors for a missing file, a non-Python file and paths outside the project', async () => {
    const p = project();
    expect((await p.call('acadus_detect_artifacts', { script: 'nope.py' })).text).toBe(
      "Script 'nope.py' does not exist.",
    );
    expect((await p.call('acadus_detect_artifacts', { script: 'notes.txt' })).text).toBe(
      "Output detection only understands Python scripts; 'notes.txt' is not a .py file.",
    );
    expect((await p.call('acadus_detect_artifacts', { script: '../outside.py' })).text).toBe(
      "Path '../outside.py' is outside the project directory.",
    );
    expect(
      (await p.call('acadus_detect_artifacts', { script: '..\\..\\outside.py' })).isError,
    ).toBe(true);
    expect((await p.call('acadus_detect_artifacts', { script: 'scripts' })).text).toBe(
      "Script 'scripts' does not exist.",
    );
  });

  it('refuses a symlink that leaves the project (AGT-27)', async () => {
    const p = project({ 'outside-target/leak.py': 'x' });
    p.platform.fs.setFile('/elsewhere/secret.py', 'plt.savefig("a.png")');
    p.platform.fs.symlink('/elsewhere', '/project/link');
    const outcome = await p.call('acadus_detect_artifacts', { script: 'link/secret.py' });
    expect(outcome).toMatchObject({
      isError: true,
      text: "Path 'link/secret.py' is outside the project directory.",
    });
    // A link that stays inside the project is fine and reports the canonical path.
    p.platform.fs.symlink('/project/scripts', '/project/inside');
    const ok = (await p.call('acadus_detect_artifacts', { script: 'inside/train.py' })).json as {
      script: string;
    };
    expect(ok.script).toBe('scripts/train.py');
  });

  it('acadus_declare_artifact rejects a bad id, an unknown kind and a missing script', async () => {
    const p = project();
    const base = {
      script: 'scripts/train.py',
      kind: 'value',
      path: 'out/metrics.json',
      selector: '$.acc',
    };
    expect((await p.call('acadus_declare_artifact', { ...base, artifactId: 'bad id' })).text).toBe(
      "Artifact id 'bad id' may only contain letters, digits and underscores (the manuscript macros only match those).",
    );
    expect(
      (await p.call('acadus_declare_artifact', { ...base, artifactId: 'acc', kind: 'chart' })).text,
    ).toBe("Unknown artifact kind 'chart'. Use 'figure' or 'value'.");
    expect(
      (await p.call('acadus_declare_artifact', { ...base, artifactId: 'acc', script: 'x.py' }))
        .text,
    ).toBe("Script 'x.py' does not exist.");
  });

  it('declares a value on a new producer, writes the manifest, rebuilds the graph and returns the snippet', async () => {
    const p = project();
    const outcome = await p.call('acadus_declare_artifact', {
      script: 'scripts/train.py',
      artifactId: 'acc',
      kind: 'VALUE',
      path: 'out/metrics.json',
      selector: '$.acc',
      format: '.2f',
      extraInputs: ['data/*.csv'],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_declare_artifact', outcome.json);
    expect(outcome.json).toEqual({
      producerId: 'train',
      createdProducer: true,
      addedArtifactIds: ['acc'],
      bindingSnippets: { acc: '\\acadusvalue{acc}' },
      problems: [],
    });
    const manifest = await p.platform.fs.readText('/project/.acadus/manifest.yaml');
    expect(manifest).toContain('id: train');
    expect(manifest).toContain('data/*.csv');
    // The next call sees the write without another rebuild.
    expect(
      p.workspace
        .get(ProvenanceGraphServiceKey)
        .graph()
        .producers.map((x) => x.id),
    ).toEqual(['train']);
    const again = (
      await p.call('acadus_declare_artifact', {
        script: 'scripts/train.py',
        artifactId: 'fig',
        kind: 'figure',
        path: 'out/fig.png',
      })
    ).json as {
      createdProducer: boolean;
      addedArtifactIds: string[];
      bindingSnippets: Record<string, string>;
    };
    expect(again.createdProducer).toBe(false);
    expect(again.addedArtifactIds).toEqual(['fig']);
    expect(again.bindingSnippets.fig).toBe(
      '% acadus:figure id=fig\n\\includegraphics{out/fig.png}',
    );
  });

  it('a blank selector counts as none; the producer id argument names the producer', async () => {
    const p = project();
    const outcome = await p.call('acadus_declare_artifact', {
      script: 'scripts/train.py',
      producerId: 'my_train',
      artifactId: 'fig',
      kind: 'figure',
      path: 'out/fig.png',
      selector: '  ',
      format: '',
    });
    expect((outcome.json as { producerId: string }).producerId).toBe('my_train');
  });

  it('acadus_register_producer registers the detected outputs by default', async () => {
    const p = project();
    const outcome = await p.call('acadus_register_producer', { script: 'scripts/train.py' });
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_register_producer', outcome.json);
    const report = outcome.json as {
      producerId: string;
      addedArtifactIds: string[];
      createdProducer: boolean;
    };
    expect(report.producerId).toBe('train');
    expect(report.createdProducer).toBe(true);
    expect(report.addedArtifactIds).toEqual(['fig_fig', 'metrics']);
    const producer = p.workspace.get(ProvenanceGraphServiceKey).graph().producers[0]!;
    expect(producer.interpreter).toBe('project');
  });

  it('register errors when nothing is detected and passes explicit artifacts, inputs and interpreter', async () => {
    const p = project();
    expect((await p.call('acadus_register_producer', { script: 'scripts/empty.py' })).text).toBe(
      "No outputs were detected in 'scripts/empty.py'. Pass the artifacts explicitly (id, kind, path, and a selector for values).",
    );
    const outcome = await p.call('acadus_register_producer', {
      script: 'scripts/empty.py',
      producerId: ' ',
      artifacts: [{ id: 'x', kind: 'value', path: 'out/x.json', selector: '$.x' }],
      inputs: ['data/a.csv'],
      interpreter: '/usr/bin/python3',
    });
    expect(outcome.isError, outcome.text).toBe(false);
    const producer = p.workspace.get(ProvenanceGraphServiceKey).graph().producers[0]!;
    expect(producer).toMatchObject({
      id: 'empty',
      interpreter: '/usr/bin/python3',
      inputs: ['data/a.csv'],
    });
  });

  it('register on an existing id merges only the artifacts', async () => {
    const p = project();
    await p.call('acadus_register_producer', {
      script: 'scripts/train.py',
      artifacts: [{ id: 'a', kind: 'figure', path: 'out/fig.png' }],
      inputs: ['data/a.csv'],
    });
    const second = (
      await p.call('acadus_register_producer', {
        script: 'scripts/train.py',
        artifacts: [{ id: 'b', kind: 'value', path: 'out/metrics.json', selector: '$.acc' }],
        inputs: ['other.csv'],
      })
    ).json as { createdProducer: boolean; addedArtifactIds: string[] };
    expect(second.createdProducer).toBe(false);
    expect(second.addedArtifactIds).toEqual(['b']);
    const producer = p.workspace.get(ProvenanceGraphServiceKey).graph().producers[0]!;
    expect(producer.inputs).toEqual(['data/a.csv']);
  });

  it('rejects a bad id inside the artifacts of register_producer', async () => {
    const p = project();
    const outcome = await p.call('acadus_register_producer', {
      script: 'scripts/train.py',
      artifacts: [{ id: 'bad-id', kind: 'figure', path: 'x.png' }],
    });
    expect(outcome.text).toContain("Artifact id 'bad-id' may only contain letters");
  });

  it('declare needs an Acadus project', async () => {
    const p = opsProject({ 'scripts/train.py': SCRIPT });
    const outcome = await p.call('acadus_declare_artifact', {
      script: 'scripts/train.py',
      artifactId: 'a',
      kind: 'figure',
      path: 'x.png',
    });
    expect(outcome.text).toContain('acadus_initialize_project');
  });

  it('reports a manifest that cannot be updated with the Kotlin text', async () => {
    const p = project({ '.acadus/manifest.yaml': 'version: 1\nproducers: [unclosed\n' });
    const outcome = await p.call('acadus_declare_artifact', {
      script: 'scripts/train.py',
      artifactId: 'a',
      kind: 'figure',
      path: 'x.png',
    });
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(
      /^The manifest could not be updated: .*Fix \.acadus\/manifest\.yaml and retry\.$/,
    );
  });
});

describe('ManifestOps on a real folder with spaces and unicode in its path', () => {
  const temps = useTempProjects();

  it('detects and registers, and a CRLF manifest keeps its line endings', async () => {
    const temp = await temps.create(undefined, {
      hostileName: true,
      files: {
        '.acadus/manifest.yaml': 'version: 1\r\nproducers: []\r\n',
        'scripts/trän ing.py': 'plt.savefig("out/ü.png")\n',
      },
    });
    const fs = new NodeFileSystem();
    const p = opsProject(
      {},
      { root: temp.dir, platform: { fs, documents: new FileDocuments(fs) } },
    );
    const found = (await p.call('acadus_detect_artifacts', { script: 'scripts/trän ing.py' }))
      .json as { artifacts: any[] };
    expect(found.artifacts.map((a) => a.path)).toEqual(['out/ü.png']);
    const outcome = await p.call('acadus_register_producer', { script: 'scripts/trän ing.py' });
    expect(outcome.isError, outcome.text).toBe(false);
    const manifest = await fs.readText(temp.resolve('.acadus/manifest.yaml'));
    expect(manifest).toContain('trän ing');
    expect(manifest.includes('\r\n')).toBe(true);
    expect(manifest.replace(/\r\n/g, '').includes('\n')).toBe(false);
  });
});

it('ManifestOps can be built without a toolbox', async () => {
  const p = project();
  const ops = new ManifestOps(p.workspace);
  expect((await ops.detectArtifacts('scripts/train.py')).artifacts).toHaveLength(2);
});
