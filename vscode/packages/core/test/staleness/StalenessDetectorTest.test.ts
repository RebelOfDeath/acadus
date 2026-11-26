import { describe, expect, it } from 'vitest';
import type { Binding } from '../../src/model/provenance';
import type { BindingSource } from '../../src/graph/bindingSource';
import { provenanceProject, recordFingerprint, type ProvenanceProject } from '../support/projects';
import {
  fingerprintVersionExplanation,
  staleReasonLabel,
  staleReasonWireName,
} from '../../src/staleness';

/** Ported from `StalenessDetectorTest.kt`. */

const MANIFEST = `
version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: [data/raw.csv, scripts/train.py]
    artifacts:
      - id: fig_loss
        kind: figure
        path: figures/loss.png
      - id: acc
        kind: value
        path: results/metrics.json
        selector: $.accuracy
        format: ".2%"
`.trimStart();

const FILES = {
  '.acadus/manifest.yaml': MANIFEST,
  'scripts/train.py': "print('hello')",
  'data/raw.csv': 'x,y\n1,2',
  'figures/loss.png': 'fake-image',
  'results/metrics.json': '{"accuracy": 0.924}',
  'paper/main.tex': '\\documentclass{article}\n',
};

function accBinding(renderedText: string | null): Binding {
  return {
    artifactId: 'acc',
    manuscriptPath: 'paper/main.tex',
    startOffset: 10,
    endOffset: 27,
    kind: 'value',
    renderedText,
  };
}

function bindingsOf(...bindings: Binding[]): BindingSource {
  return { parseAll: () => Promise.resolve({ bindings, problems: [] }) };
}

async function basicProject(
  extra: Record<string, string> = {},
  bindings?: BindingSource,
): Promise<ProvenanceProject> {
  const project = provenanceProject({ ...FILES, ...extra }, { bindings });
  await project.graph.rebuild();
  return project;
}

async function write(project: ProvenanceProject, relative: string, text: string): Promise<void> {
  await project.platform.fs.writeFile(project.workspace.resolve(relative), text);
}

async function fingerprintTrain(project: ProvenanceProject): Promise<void> {
  await recordFingerprint(project, project.graph.graph().producers[0]!);
}

describe('StalenessDetectorTest', () => {
  it('testNeverProduced', async () => {
    const project = await basicProject();
    expect((await project.detector.statusFor('fig_loss')).reason).toBe('NEVER_PRODUCED');
  });

  it('testNoneWhenFresh', async () => {
    const project = await basicProject();
    await fingerprintTrain(project);
    expect((await project.detector.statusFor('fig_loss')).reason).toBe('NONE');
    expect((await project.detector.statusFor('acc')).reason).toBe('NONE');
  });

  it('testInputChanged', async () => {
    const project = await basicProject();
    await fingerprintTrain(project);
    await write(project, 'scripts/train.py', "print('changed')");

    expect((await project.detector.statusFor('fig_loss', true)).reason).toBe('INPUT_CHANGED');
    expect((await project.detector.statusFor('acc', true)).reason).toBe('INPUT_CHANGED');
  });

  it('testOutputMissing', async () => {
    const project = await basicProject();
    await fingerprintTrain(project);
    await project.platform.fs.remove(project.workspace.resolve('figures/loss.png'));

    expect((await project.detector.statusFor('fig_loss')).reason).toBe('OUTPUT_MISSING');
  });

  it('testValueMismatch', async () => {
    const project = await basicProject({}, bindingsOf(accBinding('99.99%')));
    await fingerprintTrain(project);
    // The generated values file says 99.99% but the source (metrics.json) still says 92.40%.
    await project.graph.rebuild();

    expect((await project.detector.statusFor('acc')).reason).toBe('VALUE_MISMATCH');
  });

  it('is fresh when the rendered text equals the formatted value after trimming', async () => {
    const project = await basicProject({}, bindingsOf(accBinding('  92.40% \n')));
    await fingerprintTrain(project);
    expect((await project.detector.statusFor('acc')).reason).toBe('NONE');
  });

  it('checks every binding of the id and skips bindings without rendered text', async () => {
    const project = await basicProject(
      {},
      bindingsOf(accBinding(null), accBinding('92.40%'), accBinding('13%')),
    );
    await fingerprintTrain(project);
    expect((await project.detector.statusFor('acc')).reason).toBe('VALUE_MISMATCH');
    const onlyFine = await basicProject({}, bindingsOf(accBinding(null), accBinding('92.40%')));
    await fingerprintTrain(onlyFine);
    expect((await onlyFine.detector.statusFor('acc')).reason).toBe('NONE');
  });

  it('skips the value check when the value cannot be extracted', async () => {
    const project = await basicProject({}, bindingsOf(accBinding('whatever')));
    await fingerprintTrain(project);
    await write(project, 'results/metrics.json', '{"other": 1}');
    // The recorded output hash was of the value; with the selector finding nothing the hash is empty.
    expect((await project.detector.statusFor('acc', true)).reason).toBe('OUTPUT_DRIFTED');
  });

  it('reports OUTPUT_DRIFTED when the inputs match but the output changed', async () => {
    const project = await basicProject();
    await fingerprintTrain(project);
    await write(project, 'figures/loss.png', 'edited by hand');
    expect((await project.detector.statusFor('fig_loss', true)).reason).toBe('OUTPUT_DRIFTED');
    expect((await project.detector.statusFor('acc', true)).reason).toBe('NONE');
  });

  it('does not check the output of an artifact without a recorded hash', async () => {
    const project = await basicProject();
    const producer = project.graph.graph().producers[0]!;
    await recordFingerprint(project, producer, { outputsHash: {} });
    await write(project, 'figures/loss.png', 'edited by hand');
    expect((await project.detector.statusFor('fig_loss', true)).reason).toBe('NONE');
  });

  it('treats a directory output as existing', async () => {
    const project = provenanceProject({
      ...FILES,
      '.acadus/manifest.yaml':
        'version: 1\nproducers:\n  - {id: p, script: s.py, artifacts: [{id: d, kind: figure, path: figs}]}\n',
      's.py': 'x',
      'figs/a.png': 'a',
    });
    await project.graph.rebuild();
    await recordFingerprint(project, project.graph.graph().producers[0]!);
    expect((await project.detector.statusFor('d', true)).reason).toBe('NONE');
  });

  it('testAllStale', async () => {
    const project = await basicProject();
    const allStale = await project.detector.allStale();
    expect(allStale).toHaveLength(2);
    expect(allStale.every((s) => s.reason === 'NEVER_PRODUCED')).toBe(true);
  });

  it('testRecomputeAfterChange', async () => {
    const project = await basicProject();
    await fingerprintTrain(project);
    await write(project, 'scripts/train.py', "print('v2')");

    const staleAfter = await project.detector.recomputeAfterChange(new Set(['scripts/train.py']));

    expect(staleAfter).toHaveLength(2);
    expect(staleAfter.every((s) => s.reason === 'INPUT_CHANGED')).toBe(true);
    expect(new Set(staleAfter.map((s) => s.artifactId))).toEqual(new Set(['fig_loss', 'acc']));
    expect(project.detector.lastKnownStale()).toHaveLength(2);
  });

  it('testDependentsOf', async () => {
    const project = await basicProject();
    expect(project.graph.dependentsOf('scripts/train.py')).toEqual(new Set(['train']));
    expect(project.graph.dependentsOf('data/raw.csv')).toEqual(new Set(['train']));
    expect(project.graph.dependentsOf('unrelated.txt').size).toBe(0);
  });

  it('raises stalenessUpdated with every stale artifact after a change', async () => {
    const project = await basicProject();
    await fingerprintTrain(project);
    await write(project, 'scripts/train.py', "print('v2')");
    await project.detector.recomputeAfterChange(new Set(['scripts/train.py']));
    const events = project.platform.events.payloadsOf('stalenessUpdated');
    expect(events).toHaveLength(1);
    expect(events[0]!.statuses.map((s) => s.artifactId).sort()).toEqual(['acc', 'fig_loss']);
  });

  describe('snapshot rules (PRV-32, XC-31)', () => {
    it('statusFor returns the snapshot entry unless fresh is asked for', async () => {
      const project = await basicProject();
      await project.detector.recomputeAll();
      expect((await project.detector.statusFor('fig_loss')).reason).toBe('NEVER_PRODUCED');
      await fingerprintTrain(project);
      // The fingerprint write dropped the producer's snapshot entries, so the read is live.
      expect((await project.detector.statusFor('fig_loss')).reason).toBe('NONE');
    });

    it('lastKnownStale is empty before the first pass and computes nothing', async () => {
      const project = await basicProject();
      expect(project.detector.lastKnownStale()).toEqual([]);
      expect(project.fingerprints.inputsHashCalls).toBe(0);
      await project.detector.recomputeAll();
      expect(project.detector.lastKnownStale()).toHaveLength(2);
    });

    it('a stale snapshot cannot hide a fingerprint written during a pass', async () => {
      const project = await basicProject();
      const producer = project.graph.graph().producers[0]!;
      const pass = project.detector.recomputeAll();
      // The pass started before this write, so its NEVER_PRODUCED may not be put back.
      await recordFingerprint(project, producer);
      await pass;
      expect((await project.detector.statusFor('fig_loss')).reason).toBe('NONE');
    });

    it('a pass that started later wins over one that finished after it', async () => {
      const project = await basicProject();
      await fingerprintTrain(project);
      await project.detector.recomputeAll();
      const slow = project.fingerprints.inputsHashMatches.bind(project.fingerprints);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let first = true;
      project.fingerprints.inputsHashMatches = async (producer, fingerprint) => {
        const verdict = await slow(producer, fingerprint);
        if (first) {
          first = false;
          await gate; // the first pass waits here holding the verdict of the old files
        }
        return verdict;
      };
      const older = project.detector.recomputeAll();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await write(project, 'scripts/train.py', "print('new')");
      const newer = project.detector.recomputeAll();
      await newer;
      release();
      await older;
      expect(project.detector.lastKnownStale().map((s) => s.reason)).toEqual([
        'INPUT_CHANGED',
        'INPUT_CHANGED',
      ]);
    });

    it('checks the inputs hash of a producer once per pass however many artifacts it has', async () => {
      const project = await basicProject();
      await fingerprintTrain(project);
      project.fingerprints.inputsHashCalls = 0;
      await project.detector.recomputeAll();
      expect(project.fingerprints.inputsHashCalls).toBe(1);
    });
  });

  describe('fingerprint versions', () => {
    const v1 = (hash: string, version = 1) => ({
      producerId: 'train',
      inputsHash: hash,
      outputsHash: {},
      producedAtCommit: 'abc123',
      producedAtIso: '2026-06-21T10:00:00Z',
      producedDirty: false,
      fingerprintVersion: version,
    });

    it('testExistingGraphJsonWithoutAVersionIsReadAsVersion1AndStaysFreshAfterTheUpgrade', async () => {
      const project = await basicProject();
      const producer = project.graph.graph().producers[0]!;
      const hash = await project.fingerprints.inputsHashV1(producer);
      const cache = {
        producers: [],
        bindings: [],
        fingerprints: {
          train: {
            producerId: 'train',
            inputsHash: hash,
            outputsHash: { fig_loss: 'sha256:7a', acc: 'sha256:7b' },
            producedAtCommit: 'abc123',
            producedAtIso: '2026-06-21T10:00:00Z',
          },
        },
      };
      await write(project, '.acadus/graph.json', JSON.stringify(cache));

      await project.graph.rebuild();

      const loaded = project.graph.graph().fingerprints['train']!;
      expect(loaded.fingerprintVersion).toBe(1);
      // The version 1 hash is not the version 2 hash, yet nothing is marked stale for it.
      expect(hash).not.toBe(await project.fingerprints.inputsHash(producer));
      const status = (await project.detector.statusFor('fig_loss', true)).reason;
      expect(status).not.toBe('INPUT_CHANGED');
      expect(status).not.toBe('FINGERPRINT_VERSION');

      // And a change to an input is still seen under the old rules.
      await write(project, 'scripts/train.py', "print('changed')");
      expect((await project.detector.statusFor('fig_loss', true)).reason).toBe('INPUT_CHANGED');
    });

    it('testAVersion1HashIsNeverComparedWithAVersion2Hash', async () => {
      const project = await basicProject();
      const producer = project.graph.graph().producers[0]!;
      const fp = project.fingerprints;

      await project.graph.updateFingerprint('train', v1(await fp.inputsHash(producer), 1));
      expect((await project.detector.statusFor('fig_loss', true)).reason).toBe('INPUT_CHANGED');

      await project.graph.updateFingerprint('train', v1(await fp.inputsHashV1(producer), 2));
      expect((await project.detector.statusFor('fig_loss', true)).reason).toBe('INPUT_CHANGED');

      await project.graph.updateFingerprint('train', v1(await fp.inputsHashV1(producer), 1));
      expect(await fp.inputsHashMatches(producer, v1(await fp.inputsHashV1(producer), 1))).toBe(
        true,
      );
      expect(await fp.inputsHashMatches(producer, v1(await fp.inputsHashV1(producer), 2))).toBe(
        false,
      );
      expect(await fp.inputsHashMatches(producer, v1(await fp.inputsHash(producer), 2))).toBe(true);
    });

    it('testAFingerprintOfAVersionThisBuildDoesNotKnowNeedsRegenerationWithItsOwnReason', async () => {
      const project = await basicProject();
      const producer = project.graph.graph().producers[0]!;
      await project.graph.updateFingerprint(
        'train',
        v1(await project.fingerprints.inputsHash(producer), 3),
      );

      const status = await project.detector.statusFor('fig_loss', true);

      expect(status.reason).toBe('FINGERPRINT_VERSION');
      expect(staleReasonWireName(status.reason)).toBe('fingerprint_version');
      expect(staleReasonLabel('FINGERPRINT_VERSION')).toBe('Fingerprint from a newer Acadus');
      expect(fingerprintVersionExplanation(3)).toContain('(fingerprint version 3)');
    });

    it('uses the supported versions of the service when it has them', async () => {
      const project = await basicProject();
      const producer = project.graph.graph().producers[0]!;
      project.fingerprints.supported.delete(2);
      await recordFingerprint(project, producer);
      expect((await project.detector.statusFor('fig_loss', true)).reason).toBe(
        'FINGERPRINT_VERSION',
      );
    });

    it('testRegeneratingAVersion1FingerprintMovesItToVersion2', async () => {
      const project = await basicProject();
      const producer = project.graph.graph().producers[0]!;
      await project.graph.updateFingerprint(
        'train',
        v1(await project.fingerprints.inputsHashV1(producer)),
      );

      await recordFingerprint(project, producer);

      expect(project.graph.graph().fingerprints['train']!.fingerprintVersion).toBe(2);
      expect((await project.detector.statusFor('fig_loss', true)).reason).not.toBe('INPUT_CHANGED');
    });
  });
});

describe('stale reason texts', () => {
  it('has the Kotlin texts', () => {
    expect(staleReasonLabel('INPUT_CHANGED')).toBe('Input changed');
    expect(staleReasonLabel('OUTPUT_MISSING')).toBe('Output file missing');
    expect(staleReasonLabel('NEVER_PRODUCED')).toBe('Never produced');
    expect(staleReasonLabel('VALUE_MISMATCH')).toBe('Value mismatch');
    expect(staleReasonLabel('OUTPUT_DRIFTED')).toBe('Output changed outside Acadus');
    expect(staleReasonLabel('NONE')).toBe('');
    expect(staleReasonWireName('NONE')).toBe('fresh');
    expect(staleReasonWireName('INPUT_CHANGED')).toBe('input_changed');
    expect(fingerprintVersionExplanation(7)).toBe(
      'This fingerprint was written by a newer version of Acadus (fingerprint version 7) and cannot be checked here. Regenerate the artifact, or update the plugin.',
    );
  });
});
