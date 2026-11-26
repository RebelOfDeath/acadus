import { describe, expect, it } from 'vitest';
import {
  explainFreshness,
  environmentChangeNote,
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

  describe('a version 2 fingerprint recorded under another environment (decision L20)', () => {
    const identity = (text: string) => ({ kind: 'bare', identity: text });

    /** The run record of the run that wrote the fingerprint, with the identity it recorded. */
    function runRecord(inputsHash: string, recorded: string): string {
      return JSON.stringify({
        schema_version: 2,
        run_id: 'train-1',
        producer_id: 'train',
        runner: 'built-in',
        state: 'finished',
        state_history: [],
        timestamp: '2026-06-21T10:00:00.000Z',
        inputs_hash: inputsHash,
        environment_identity: identity(recorded),
      });
    }

    async function recordedUnder(recorded: string, interpreter?: string) {
      const p = await project();
      if (interpreter) {
        p.platform.process.when([interpreter, '--version'], { stdout: 'Python 3.11.4' });
        p.graph.graph().producers[0]!.interpreter = interpreter;
      }
      const hash = await p.fingerprints.inputsHash(train(p), { environment: identity(recorded) });
      await recordFingerprint(p, train(p), { inputsHash: hash, outputsHash: {} });
      p.platform.fs.setFile('/project/.acadus/runs/train-1.json', runRecord(hash, recorded));
      return p;
    }

    it('names both identities when the python version is no longer known and offers regeneration', async () => {
      const p = await recordedUnder('python=3.12.10');
      const report = (await explainFreshness(p.workspace, 'train'))!;
      expect(report.inputsHashMatches).toBe(false);
      expect(report.environmentChange).toEqual({
        recorded: 'python=3.12.10',
        current: 'python=unknown',
      });
      expect(report.environmentNote).toBe(
        environmentChangeNote('python=3.12.10', 'python=unknown'),
      );
      expect(report.summary).toContain('it was python=3.12.10, and it is python=unknown now');
      expect(report.offerRegenerate).toBe(true);
      expect(report.recordedByAnotherEnvironment).toBe(false);
    });

    it('names both identities when another python version is selected', async () => {
      const p = await recordedUnder('python=3.12.10', '/venv/bin/python');
      const report = (await explainFreshness(p.workspace, 'train'))!;
      expect(report.environmentChange).toEqual({
        recorded: 'python=3.12.10',
        current: 'python=3.11.4',
      });
      expect(report.offerRegenerate).toBe(true);
    });

    it('says nothing about the environment when the identity is the same and an input changed', async () => {
      const p = await recordedUnder('python=unknown');
      p.platform.fs.setFile('/project/scripts/train.py', "print('edited')");
      p.fingerprints.invalidateCache();
      const report = (await explainFreshness(p.workspace, 'train'))!;
      expect(report.inputsHashMatches).toBe(false);
      expect(report.environmentChange).toBeUndefined();
      expect(report.environmentNote).toBeUndefined();
      expect(report.offerRegenerate).toBe(false);
    });

    it('says nothing when the recorded identity cannot be found (no run record)', async () => {
      const p = await recordedUnder('python=3.12.10');
      await p.platform.fs.remove('/project/.acadus/runs/train-1.json');
      const report = (await explainFreshness(p.workspace, 'train'))!;
      expect(report.environmentChange).toBeUndefined();
    });

    it('says nothing for a fingerprint that matches', async () => {
      const p = await project();
      await recordFingerprint(p, train(p));
      expect((await explainFreshness(p.workspace, 'train'))!.environmentChange).toBeUndefined();
    });
  });
});
