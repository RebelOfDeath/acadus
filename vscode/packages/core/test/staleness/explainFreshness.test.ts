import { describe, expect, it } from 'vitest';
import {
  explainFreshness,
  fingerprintVersionExplanation,
  VERSION_1_ENVIRONMENT_NOTE,
} from '../../src/staleness';
import { provenanceProject, recordFingerprint, type ProvenanceProject } from '../support/projects';

const MANIFEST = `
version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: [data/raw.csv, "data/*.csv", scripts/train.py, missing/file.txt]
    artifacts:
      - {id: fig_loss, kind: figure, path: figures/loss.png}
      - {id: acc, kind: value, path: results/metrics.json, selector: "$.accuracy", format: ".2%"}
`.trimStart();

async function project(): Promise<ProvenanceProject> {
  const p = provenanceProject({
    '.acadus/manifest.yaml': MANIFEST,
    'scripts/train.py': "print('hello')",
    'data/raw.csv': 'x,y\n1,2',
    'figures/loss.png': 'fake-image',
    'results/metrics.json': '{"accuracy": 0.924}',
  });
  await p.graph.rebuild();
  return p;
}

const train = (p: ProvenanceProject) => p.graph.graph().producers[0]!;

describe('Explain Freshness text (PRV-33)', () => {
  it('has no report for an unknown producer', async () => {
    expect(await explainFreshness((await project()).workspace, 'nope')).toBeUndefined();
  });

  it('shows fresh artifacts and a matching inputs hash', async () => {
    const p = await project();
    await recordFingerprint(p, train(p));
    const report = (await explainFreshness(p.workspace, 'train'))!;
    expect(report.title).toBe("Acadus: Freshness for 'train'");
    expect(report.summary).toBe(
      ['fig_loss: fresh', 'acc: fresh', '', 'Inputs hash: MATCH (fingerprint version 2)'].join(
        '\n',
      ),
    );
    expect(report.inputsHashMatches).toBe(true);
    expect(report.offerRegenerate).toBe(false);
    expect(report.recordedByAnotherEnvironment).toBe(false);
  });

  it('names the reason per artifact and shows 20 characters of both hashes when an input changed', async () => {
    const p = await project();
    await recordFingerprint(p, train(p));
    p.platform.fs.setFile('/project/scripts/train.py', "print('edited')");
    p.fingerprints.invalidateCache();
    const report = (await explainFreshness(p.workspace, 'train'))!;
    const [first, second, blank, headline, recorded, current] = report.summary.split('\n');
    expect(first).toBe('fig_loss: Input changed');
    expect(second).toBe('acc: Input changed');
    expect(blank).toBe('');
    expect(headline).toBe('Inputs hash CHANGED (fingerprint version 2)');
    expect(recorded).toMatch(/^ {2}Recorded: sha256:[0-9a-f]{13}…$/);
    expect(current).toMatch(/^ {2}Current: {2}sha256:[0-9a-f]{13}…$/);
    expect(recorded!.slice(12)).not.toBe(current!.slice(12));
    expect(report.recordedByAnotherEnvironment).toBe(false);
    expect(report.offerRegenerate).toBe(false);
  });

  it('lists every non-glob input and the script, sorted, with the prefix of the current hash or missing', async () => {
    const p = await project();
    await recordFingerprint(p, train(p));
    const report = (await explainFreshness(p.workspace, 'train'))!;
    expect(report.inputs.map((row) => row.path)).toEqual([
      'data/raw.csv',
      'missing/file.txt',
      'scripts/train.py',
    ]);
    expect(report.inputs[0]!.hashPrefix).toMatch(/^sha256:[0-9a-f]{13}…$/);
    expect(report.inputs[1]!.hashPrefix).toBe('missing');
  });

  it('adds the script to the table when it is not an input', async () => {
    const p = provenanceProject({
      '.acadus/manifest.yaml':
        'version: 1\nproducers:\n  - {id: t, script: s.py, inputs: [d.csv], artifacts: []}\n',
      's.py': 'x',
      'd.csv': 'a',
    });
    await p.graph.rebuild();
    const report = (await explainFreshness(p.workspace, 't'))!;
    expect(report.inputs.map((row) => row.path)).toEqual(['d.csv', 's.py']);
    expect(report.summary.startsWith('Inputs hash CHANGED')).toBe(true);
  });

  it('shows the explanation for a fingerprint version this build does not know', async () => {
    const p = await project();
    await recordFingerprint(p, train(p), { fingerprintVersion: 3 });
    const report = (await explainFreshness(p.workspace, 'train'))!;
    expect(report.inputsLine).toBe(fingerprintVersionExplanation(3));
    expect(report.summary.split('\n')[0]).toBe('fig_loss: Fingerprint from a newer Acadus');
    expect(report.offerRegenerate).toBe(true);
    expect(report.recordedByAnotherEnvironment).toBe(false);
  });

  it('says a version 1 mismatch may come from another environment and offers regeneration (decision L2)', async () => {
    const p = await project();
    await recordFingerprint(p, train(p), {
      fingerprintVersion: 1,
      inputsHash: `sha256:${'0'.repeat(64)}`,
    });
    const report = (await explainFreshness(p.workspace, 'train'))!;
    expect(report.fingerprintVersion).toBe(1);
    expect(report.recordedByAnotherEnvironment).toBe(true);
    expect(report.offerRegenerate).toBe(true);
    expect(report.environmentNote).toBe(VERSION_1_ENVIRONMENT_NOTE);
    expect(report.summary).toContain('Inputs hash CHANGED (fingerprint version 1)');
    expect(report.summary).toContain(VERSION_1_ENVIRONMENT_NOTE);
    expect(report.summary.split('\n')[0]).toBe('fig_loss: Input changed');
  });

  it('does not suggest another environment for a version 1 fingerprint that still matches', async () => {
    const p = await project();
    await recordFingerprint(p, train(p), {
      fingerprintVersion: 1,
      inputsHash: await p.fingerprints.inputsHashV1(train(p)),
      outputsHash: {},
    });
    const report = (await explainFreshness(p.workspace, 'train'))!;
    expect(report.inputsHashMatches).toBe(true);
    expect(report.recordedByAnotherEnvironment).toBe(false);
    expect(report.offerRegenerate).toBe(false);
    expect(report.inputsLine).toBe('Inputs hash: MATCH (fingerprint version 1)');
  });

  it('shows a producer that never ran', async () => {
    const p = await project();
    const report = (await explainFreshness(p.workspace, 'train'))!;
    expect(report.summary.split('\n').slice(0, 3)).toEqual([
      'fig_loss: Never produced',
      'acc: Never produced',
      '',
    ]);
    expect(report.recordedInputsHash).toBeUndefined();
    expect(report.inputsLine).toContain('Recorded: N/A…');
  });

  it('reports the output file missing', async () => {
    const p = await project();
    await recordFingerprint(p, train(p));
    await p.platform.fs.remove('/project/figures/loss.png');
    const report = (await explainFreshness(p.workspace, 'train'))!;
    expect(report.artifacts).toEqual([
      { artifactId: 'fig_loss', text: 'Output file missing' },
      { artifactId: 'acc', text: 'fresh' },
    ]);
  });
});
