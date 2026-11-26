import { utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FingerprintServiceKey } from '../../src/contracts';
import type { FileSystem } from '../../src/contracts';
import { registerGitServices } from '../../src/git';
import type { ArtifactDecl, Fingerprint, Producer } from '../../src/model/provenance';
import { NodeFileSystem, SystemClock } from '../../src/node';
import {
  FingerprintDetailsKey,
  InterpreterLocatorKey,
  inputsHashV1,
  LOCKFILES,
  registerRunFormatServices,
} from '../../src/runformat';
import { createDiskTree } from '../../src/node';
import { createTestWorkspace, FakeProcessRunner, InMemoryFileSystem } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const ROOT = '/project';

function producer(overrides: Partial<Producer> = {}): Producer {
  return {
    id: 'train',
    script: 'scripts/train.py',
    interpreter: 'project',
    inputs: ['data/raw.csv', 'scripts/train.py'],
    artifacts: [],
    args: [],
    env: {},
    tests: [],
    ...overrides,
  };
}

function inMemory(
  files: Record<string, string | Uint8Array> = {},
  python?: Record<string, string>,
) {
  const process = new FakeProcessRunner();
  for (const [interpreter, output] of Object.entries(python ?? {})) {
    process.when([interpreter, '--version'], { stdout: output });
  }
  const absolute = Object.fromEntries(Object.entries(files).map(([k, v]) => [`${ROOT}/${k}`, v]));
  const { workspace, platform } = createTestWorkspace({
    root: ROOT,
    files: absolute,
    platform: { process },
    registrations: [registerRunFormatServices, registerGitServices],
  });
  return { service: workspace.get(FingerprintDetailsKey), workspace, platform, process };
}

const raw = (content: string): Record<string, string> => ({
  'scripts/train.py': "print('v1')",
  'data/raw.csv': 'x,y\n1,2',
  'unrelated.txt': content,
});

describe('FingerprintService inputs hash', () => {
  it('testChangingScriptChangesInputsHash', async () => {
    const { service, platform } = inMemory(raw('hello'));
    const hash1 = await service.inputsHash(producer());
    platform.fs.setFile(`${ROOT}/scripts/train.py`, "print('v2')");
    service.invalidateCache();
    const hash2 = await service.inputsHash(producer());
    expect(hash1).not.toBe(hash2);
    expect(hash1).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hash2).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('testLatexEngineSettingDoesNotChangeInputsHash', async () => {
    const { service, platform } = inMemory({ 'scripts/engine_probe.py': "print('v1')" });
    const p = producer({ id: 'engine_probe', script: 'scripts/engine_probe.py', inputs: [] });
    await platform.settings.update('acadus.latex.engine', 'latexmk', 'user');
    const before = await service.inputsHash(p);
    await platform.settings.update('acadus.latex.engine', 'xelatex', 'user');
    const after = await service.inputsHash(p);
    expect(after).toBe(before);
  });

  it('testInterpreterPathIsNotPartOfTheInputsHashButItsVersionIs', async () => {
    const { service } = inMemory({ 'scripts/train.py': "print('v1')" });
    const a = producer({ interpreter: '/opt/env-a/bin/python', inputs: [] });
    // Neither interpreter exists, so both are `python=unknown`; their paths belong to one machine and are not hashed.
    const b = { ...a, interpreter: '/opt/env-b/bin/python' };
    expect(await service.inputsHash(a)).toBe(await service.inputsHash(b));
    expect((await service.environmentIdentityFor(a)).identity).not.toContain('/opt/env-a');
    // The version 1 hash did tell the paths apart; fingerprints written under it are still checked that way.
    expect(await service.inputsHashV1(a)).not.toBe(await service.inputsHashV1(b));
    const other = { kind: 'bare', identity: 'python=3.11.9' };
    expect(await service.inputsHash(a, { environment: other })).not.toBe(
      await service.inputsHash(a),
    );
  });

  it('the Python version of the interpreter is part of the hash', async () => {
    const files = { 'scripts/train.py': "print('v1')" };
    const p = producer({ interpreter: '/py/bin/python', inputs: [] });
    const v312 = inMemory(files, { '/py/bin/python': 'Python 3.12.4\n' }).service;
    const v313 = inMemory(files, { '/py/bin/python': 'Python 3.13.0\n' }).service;
    expect((await v312.environmentIdentityFor(p)).identity).toBe('python=3.12.4');
    expect(await v312.inputsHash(p)).not.toBe(await v313.inputsHash(p));
  });

  it('testChangingUnrelatedFileDoesNotChangeInputsHash', async () => {
    const { service, platform } = inMemory(raw('hello'));
    const hash1 = await service.inputsHash(producer());
    platform.fs.setFile(`${ROOT}/unrelated.txt`, 'world');
    service.invalidateCache();
    expect(await service.inputsHash(producer())).toBe(hash1);
  });

  it('testScriptIsImplicitInput', async () => {
    const { service } = inMemory(raw('x'));
    const withScript = producer({ inputs: ['data/raw.csv', 'scripts/train.py'] });
    const withoutScript = producer({ inputs: ['data/raw.csv'] });
    expect(await service.inputsHash(withScript)).toBe(await service.inputsHash(withoutScript));
  });

  it('a missing input is skipped, a folder input too', async () => {
    const { service, platform } = inMemory({ 'scripts/train.py': 'x', 'data/a.csv': '1' });
    const base = await service.inputsHash(producer({ inputs: [] }));
    expect(await service.inputsHash(producer({ inputs: ['nothing.csv'] }))).toBe(base);
    expect(await service.inputsHash(producer({ inputs: ['data'] }))).toBe(base);
    platform.fs.setFile(`${ROOT}/nothing.csv`, 'now it exists');
    expect(await service.inputsHash(producer({ inputs: ['nothing.csv'] }))).not.toBe(base);
  });

  it('an invalid glob is a fingerprint error that names the producer', async () => {
    const { service } = inMemory({ 'scripts/train.py': 'x' });
    await expect(service.inputsHash(producer({ inputs: ['data/[abc'] }))).rejects.toThrow(
      /'train'.*not valid/,
    );
  });

  it('an unknown environment kind and an empty identity are refused', async () => {
    const { service } = inMemory({ 'scripts/train.py': 'x' });
    await expect(
      service.inputsHash(producer(), { environment: { kind: 'vm', identity: 'x' } }),
    ).rejects.toThrow('not one of');
    await expect(
      service.inputsHash(producer(), { environment: { kind: 'bare', identity: '' } }),
    ).rejects.toThrow('non-empty');
  });

  it('params and seed are part of the hash, in any key order, and an empty map is none', async () => {
    const { service } = inMemory({ 'scripts/train.py': 'x' });
    const p = producer({ inputs: [] });
    const none = await service.inputsHash(p);
    expect(await service.inputsHash(p, { params: {} })).toBe(none);
    expect(await service.inputsHash(p, { params: { a: 1, b: 2 } })).toBe(
      await service.inputsHash(p, { params: { b: 2, a: 1 } }),
    );
    expect(await service.inputsHash(p, { params: { a: 1 } })).not.toBe(none);
    expect(await service.inputsHash(p, { seed: 0 })).not.toBe(none);
    expect(await service.inputsHash(p, { seed: 0 })).not.toBe(
      await service.inputsHash(p, { seed: 1 }),
    );
    await expect(service.inputsHash(p, { params: { n: Number.NaN } })).rejects.toThrow(
      'NaN or infinity',
    );
    await expect(service.inputsHash(p, { params: { n: 2 ** 60 } })).rejects.toThrow('beyond 2^53');
  });
});

describe('environment identity (RUN-17, PRV-27)', () => {
  it('has the lock hash and the Python version, the first lockfile first', async () => {
    const { service } = inMemory(
      { 'uv.lock': 'uv', 'poetry.lock': 'poetry', 'scripts/train.py': 'x' },
      { '/py/bin/python': 'Python 3.12.4\n' },
    );
    const identity = await service.environmentIdentity('/py/bin/python');
    const { sha256Hash } = await import('../../src/node');
    expect(identity).toEqual({ kind: 'bare', identity: `lock=${sha256Hash('uv')};python=3.12.4` });
    expect(LOCKFILES[0]).toBe('uv.lock');
  });

  it('falls through the list of lockfiles', async () => {
    const { service } = inMemory({ 'conda-lock.yml': 'c' }, { '/py/bin/python': 'Python 3.11.0' });
    expect((await service.environmentIdentity('/py/bin/python')).identity).toMatch(
      /^lock=sha256:[0-9a-f]{64};python=3\.11\.0$/,
    );
  });

  it('says python=unknown with a note when the version cannot be determined', async () => {
    const { service } = inMemory({});
    expect(await service.environmentIdentity('/gone/python')).toEqual({
      kind: 'bare',
      identity: 'python=unknown',
      details: { note: "The interpreter's version could not be determined." },
    });
    expect((await service.environmentIdentity(undefined)).identity).toBe('python=unknown');
    expect((await service.environmentIdentity('  ')).identity).toBe('python=unknown');
  });

  it('python=unknown changes the hash against a known version', async () => {
    const files = { 'scripts/train.py': 'x' };
    const p = producer({ interpreter: '/py/bin/python', inputs: [] });
    const known = inMemory(files, { '/py/bin/python': 'Python 3.12.4' }).service;
    const unknown = inMemory(files).service;
    expect(await known.inputsHash(p)).not.toBe(await unknown.inputsHash(p));
  });

  it('probes an interpreter once', async () => {
    const { service, process } = inMemory(
      { 'scripts/train.py': 'x' },
      { '/py/bin/python': 'Python 3.12.4' },
    );
    const p = producer({ interpreter: '/py/bin/python', inputs: [] });
    await service.inputsHash(p);
    await service.inputsHash(p);
    await service.environmentIdentityFor(p);
    expect(process.callsTo('python')).toHaveLength(1);
  });

  it('reads a version printed on standard error, and a blank answer as unknown', async () => {
    const process = new FakeProcessRunner()
      .when(['/old/python', '--version'], { stderr: 'Python 2.7.18\n' })
      .when(['/blank/python', '--version'], { stdout: '\n' });
    const { workspace } = createTestWorkspace({
      root: ROOT,
      platform: { process },
      registrations: [registerRunFormatServices],
    });
    const service = workspace.get(FingerprintDetailsKey);
    expect((await service.environmentIdentity('/old/python')).identity).toBe('python=2.7.18');
    expect((await service.environmentIdentity('/blank/python')).identity).toBe('python=unknown');
  });

  it('asks the interpreter locator that the extension registered', async () => {
    const { workspace } = createTestWorkspace({
      root: ROOT,
      files: { [`${ROOT}/scripts/train.py`]: 'x', '/from/python/ext': '#!/bin/sh' },
      platform: {
        process: new FakeProcessRunner().when(['/from/python/ext', '--version'], {
          stdout: 'Python 3.10.1',
        }),
      },
      registrations: [
        registerRunFormatServices,
        (registry) =>
          registry.register(InterpreterLocatorKey, () => ({
            locate: () => Promise.resolve('/from/python/ext'),
          })),
      ],
    });
    const identity = await workspace.get(FingerprintDetailsKey).environmentIdentityFor(producer());
    expect(identity.identity).toBe('python=3.10.1');
  });

  it('finds a virtual environment in the project when nothing else names an interpreter', async () => {
    const { service } = inMemory(
      { '.venv/bin/python': '#!/bin/sh' },
      { [`${ROOT}/.venv/bin/python`]: 'Python 3.9.7' },
    );
    expect((await service.environmentIdentityFor(producer())).identity).toBe('python=3.9.7');
    // A producer that names its own interpreter keeps it, even when it does not exist.
    expect(
      (await service.environmentIdentityFor(producer({ interpreter: '/nope/python' }))).identity,
    ).toBe('python=unknown');
  });
});

describe('interpreter resolution shared with the built-in runner (decision L20)', () => {
  const files = { [`${ROOT}/scripts/train.py`]: 'x' };

  function withProcess(
    process: FakeProcessRunner,
    locator?: string,
    extraFiles: Record<string, string> = {},
  ) {
    return createTestWorkspace({
      root: ROOT,
      files: { ...files, ...extraFiles },
      platform: { process },
      registrations: [
        registerRunFormatServices,
        ...(locator === undefined
          ? []
          : [
              (registry: Parameters<typeof registerRunFormatServices>[0]) =>
                registry.register(InterpreterLocatorKey, () => ({
                  locate: () => Promise.resolve(locator),
                })),
            ]),
      ],
    });
  }

  it('with no interpreter selected, the identity is the one of python3 on PATH', async () => {
    const process = new FakeProcessRunner().when(['python3', '--version'], {
      stdout: 'Python 3.12.10\n',
    });
    const { workspace } = withProcess(process);
    const identity = await workspace.get(FingerprintDetailsKey).environmentIdentityFor(producer());
    expect(identity.identity).toBe('python=3.12.10');
    expect(identity.details).toBeUndefined();
  });

  it('falls through to python when python3 does not run', async () => {
    const process = new FakeProcessRunner().when(['python', '--version'], {
      stdout: 'Python 3.9.1',
    });
    const { workspace } = withProcess(process);
    expect(
      (await workspace.get(FingerprintDetailsKey).environmentIdentityFor(producer())).identity,
    ).toBe('python=3.9.1');
  });

  it('the locator wins over PATH when its file exists', async () => {
    const process = new FakeProcessRunner()
      .when(['/sel/python', '--version'], { stdout: 'Python 3.11.2' })
      .when(['python3', '--version'], { stdout: 'Python 3.12.10' });
    const { workspace } = withProcess(process, '/sel/python', { '/sel/python': '#!/bin/sh' });
    expect(
      (await workspace.get(FingerprintDetailsKey).environmentIdentityFor(producer())).identity,
    ).toBe('python=3.11.2');
    expect(process.callsTo('python3')).toHaveLength(0);
  });

  it('a locator answer that does not exist falls through to PATH, as the runner does', async () => {
    const process = new FakeProcessRunner().when(['python3', '--version'], {
      stdout: 'Python 3.12.10',
    });
    const { workspace } = withProcess(process, '/gone/python');
    expect(
      (await workspace.get(FingerprintDetailsKey).environmentIdentityFor(producer())).identity,
    ).toBe('python=3.12.10');
  });

  it('with nothing found the identity is python=unknown, with the note', async () => {
    const { workspace } = withProcess(new FakeProcessRunner());
    expect(await workspace.get(FingerprintDetailsKey).environmentIdentityFor(producer())).toEqual({
      kind: 'bare',
      identity: 'python=unknown',
      details: { note: "The interpreter's version could not be determined." },
    });
  });

  it('a producer that names its own interpreter never falls back to PATH', async () => {
    const process = new FakeProcessRunner().when(['python3', '--version'], {
      stdout: 'Python 3.12.10',
    });
    const { workspace } = withProcess(process);
    const identity = await workspace
      .get(FingerprintDetailsKey)
      .environmentIdentityFor(producer({ interpreter: '/nope/python' }));
    expect(identity.identity).toBe('python=unknown');
  });

  it('the identity equals the one the built-in runner resolves to, and PATH is probed once per service', async () => {
    const { resolveProjectInterpreter } = await import('../../src/exec/interpreter');
    const process = new FakeProcessRunner().when(['python3', '--version'], {
      stdout: 'Python 3.12.10',
    });
    const { workspace } = withProcess(process);
    const service = workspace.get(FingerprintDetailsKey);
    const resolved = await resolveProjectInterpreter(workspace, producer());
    expect(resolved).toBe('python3');
    const before = process.callsTo('python3').length;
    await service.environmentIdentityFor(producer());
    await service.environmentIdentityFor(producer());
    await service.inputsHash(producer());
    // One probe for the version of `python3`, one for the PATH answer; later calls use both caches.
    expect(process.callsTo('python3').length - before).toBe(2);
  });
});

describe('fingerprint versions (RUN-14, RUN-19, PRV-28, L2)', () => {
  const files = { 'scripts/train.py': "print('v1')", 'data/raw.csv': 'x,y\n1,2' };

  function fingerprint(inputsHash: string, version: number): Fingerprint {
    return {
      producerId: 'train',
      inputsHash,
      outputsHash: {},
      producedAtCommit: null,
      producedAtIso: null,
      producedDirty: false,
      fingerprintVersion: version,
    };
  }

  it('checks a version 2 fingerprint under version 2 and notices a change', async () => {
    const { service, platform } = inMemory(files);
    const recorded = await service.inputsHash(producer());
    expect(await service.inputsHashMatches(producer(), fingerprint(recorded, 2))).toBe(true);
    platform.fs.setFile(`${ROOT}/data/raw.csv`, 'changed');
    service.invalidateCache();
    const check = await service.check(producer(), fingerprint(recorded, 2));
    expect(check).toEqual({
      matches: false,
      version: 2,
      supported: true,
      recordedByAnotherEnvironment: false,
    });
  });

  it("checks a version 1 fingerprint recorded with this machine's signature", async () => {
    const { service, platform } = inMemory(files, { '/py/bin/python': 'Python 3.12.4' });
    const p = producer({ interpreter: '/py/bin/python' });
    const recorded = await service.inputsHashV1(p);
    expect(await service.inputsHashMatches(p, fingerprint(recorded, 1))).toBe(true);
    expect(await service.check(p, fingerprint(recorded, 1))).toMatchObject({
      matches: true,
      recordedByAnotherEnvironment: false,
    });
    platform.fs.setFile(`${ROOT}/data/raw.csv`, 'changed');
    service.invalidateCache();
    expect((await service.check(p, fingerprint(recorded, 1))).matches).toBe(false);
  });

  it('checks a version 1 fingerprint recorded with the older project-wide signature, for any LaTeX engine', async () => {
    const process = new FakeProcessRunner().when(['/proj/python', '--version'], {
      stdout: 'Python 3.12.4',
    });
    const { workspace } = createTestWorkspace({
      root: ROOT,
      files: Object.fromEntries(Object.entries(files).map(([k, v]) => [`${ROOT}/${k}`, v])),
      platform: { process },
      registrations: [
        registerRunFormatServices,
        (registry) =>
          registry.register(InterpreterLocatorKey, () => ({
            locate: (p: Producer | null) =>
              Promise.resolve(p === null ? '/proj/python' : undefined),
          })),
      ],
    });
    const service = workspace.get(FingerprintDetailsKey);
    const hashes = await service.legacyInputsHashes(producer());
    expect(new Set(hashes).size).toBe(4);
    for (const hash of hashes)
      expect(await service.inputsHashMatchesAt(producer(), hash, 1)).toBe(true);
    expect(await service.inputsHashMatchesAt(producer(), `sha256:${'0'.repeat(64)}`, 1)).toBe(
      false,
    );
  });

  it('never compares a version 1 hash with a version 2 hash', async () => {
    const { service } = inMemory(files);
    const v2 = await service.inputsHash(producer());
    const v1 = await service.inputsHashV1(producer());
    expect(v1).not.toBe(v2);
    expect(await service.inputsHashMatchesAt(producer(), v1, 2)).toBe(false);
    expect(await service.inputsHashMatchesAt(producer(), v2, 1)).toBe(false);
  });

  it('tells a version 1 fingerprint from another environment from a version 2 one that changed (L2)', async () => {
    const { service } = inMemory(files);
    // A hash recorded under a signature of another machine, as PyCharm writes it.
    const fromPyCharm = await inputsHashV1(
      createDiskTree('/nonexistent'),
      producer({ inputs: [], script: '' }),
      'interpreter:/Users/x/.venvs/p/bin/python;version:Python 3.12.4',
    );
    const check = await service.check(producer(), fingerprint(fromPyCharm, 1));
    expect(check).toEqual({
      matches: false,
      version: 1,
      supported: true,
      recordedByAnotherEnvironment: true,
    });
    const v2 = await service.check(producer(), fingerprint(fromPyCharm, 2));
    expect(v2.recordedByAnotherEnvironment).toBe(false);
  });

  it('an unknown version never matches and says it is unsupported', async () => {
    const { service } = inMemory(files);
    const recorded = await service.inputsHash(producer());
    expect(service.supports(1)).toBe(true);
    expect(service.supports(2)).toBe(true);
    expect(service.supports(3)).toBe(false);
    expect(service.supports(0)).toBe(false);
    expect(await service.inputsHashMatchesAt(producer(), recorded, 3)).toBe(false);
    expect(await service.check(producer(), fingerprint(recorded, 3))).toEqual({
      matches: false,
      version: 3,
      supported: false,
      recordedByAnotherEnvironment: false,
    });
    expect(await service.currentInputsHash(producer(), 3)).toBe('');
    expect(await service.currentInputsHash(producer(), 2)).toBe(recorded);
    expect(await service.currentInputsHash(producer(), 1)).toBe(
      await service.inputsHashV1(producer()),
    );
  });

  it('the port key gives the same service', async () => {
    const { workspace } = inMemory(files);
    expect(workspace.get(FingerprintServiceKey)).toBe(workspace.get(FingerprintDetailsKey));
  });
});

describe('output hashes (RUN-16, PRV-30)', () => {
  const value = (overrides: Partial<ArtifactDecl> = {}): ArtifactDecl => ({
    id: 'acc',
    kind: 'value',
    path: 'results/metrics.json',
    selector: '$.accuracy',
    format: '.2%',
    ...overrides,
  });

  it('testValueArtifactHashTracksSelectedValue', async () => {
    const { service, platform } = inMemory({
      'results/metrics.json': '{"accuracy": 0.924, "loss": 0.3}',
    });
    const hash1 = await service.outputHash(value());
    platform.fs.setFile(`${ROOT}/results/metrics.json`, '{"accuracy": 0.924, "loss": 0.1}');
    service.invalidateCache();
    expect(await service.outputHash(value())).toBe(hash1);
    platform.fs.setFile(`${ROOT}/results/metrics.json`, '{"accuracy": 0.9385, "loss": 0.1}');
    service.invalidateCache();
    expect(await service.outputHash(value())).not.toBe(hash1);
  });

  it('hashes the formatted text of a value', async () => {
    const { service } = inMemory({ 'results/metrics.json': '{"acc": 0.9245}' });
    const { sha256Hash } = await import('../../src/node');
    expect(await service.outputHash(value({ selector: '$.acc' }))).toBe(sha256Hash('92.45%'));
  });

  it('testFigureArtifactHashesWholeFile', async () => {
    const { service, platform } = inMemory({ 'figures/loss.png': 'fake-image-data-v1' });
    const figure: ArtifactDecl = { id: 'fig_loss', kind: 'figure', path: 'figures/loss.png' };
    const hash1 = await service.outputHash(figure);
    platform.fs.setFile(`${ROOT}/figures/loss.png`, 'fake-image-data-v2');
    service.invalidateCache();
    expect(await service.outputHash(figure)).not.toBe(hash1);
  });

  it('has no hash for a missing file, a folder, a selector that finds nothing, or a format outside the fixed set', async () => {
    const { service } = inMemory({
      'results/metrics.json': '{"accuracy": 0.924}',
      'out/a.txt': 'a',
    });
    expect(await service.outputHash(value({ path: 'results/none.json' }))).toBe('');
    expect(await service.outputHash({ id: 'd', kind: 'figure', path: 'out' })).toBe('');
    expect(await service.outputHash(value({ selector: '$.missing' }))).toBe('');
    expect(await service.outputHash(value({ format: '%e' }))).toBe('');
    // The value still renders in the manuscript.
    expect(await service.extractFormattedValue(value({ format: '%e' }))).toBe('9.240000e-01');
  });

  it('testValueArtifactExtractsWithJsonPrefixSelector', async () => {
    const { service } = inMemory({ 'results/metrics.json': '{"accuracy": 0.924}' });
    const artifact = value({ selector: 'json:.accuracy' });
    expect(await service.extractFormattedValue(artifact)).toBe('92.40%');
    expect(await service.outputHash(artifact)).toMatch(/^sha256:/);
  });

  it('testExtractFormattedValue and the cases without a value', async () => {
    const { service } = inMemory({ 'results/metrics.json': '{"accuracy": 0.924}', 'f.png': 'x' });
    expect(await service.extractFormattedValue(value())).toBe('92.40%');
    expect(
      await service.extractFormattedValue(value({ path: 'results/none.json' })),
    ).toBeUndefined();
    expect(await service.extractFormattedValue(value({ selector: '$.nothing' }))).toBeUndefined();
    expect(await service.extractFormattedValue(value({ selector: null }))).toBeUndefined();
    expect(
      await service.extractFormattedValue({ id: 'f', kind: 'figure', path: 'f.png' }),
    ).toBeUndefined();
  });

  it('reads a CSV value and a file that is not UTF-8', async () => {
    const { service } = inMemory({
      'results/log.csv': 'epoch,acc\n1,0.5\n2,0.756\n',
      'results/latin.json': Buffer.from('{"v": "caf\xe9"}', 'latin1'),
    });
    expect(
      await service.extractFormattedValue(
        value({ path: 'results/log.csv', selector: 'csv:col=acc,row=last', format: '.1%' }),
      ),
    ).toBe('75.6%');
    // The invalid byte reads as U+FFFD, as Java decodes it.
    expect(
      await service.extractFormattedValue(
        value({ path: 'results/latin.json', selector: '$.v', format: null }),
      ),
    ).toBe('caf�');
  });
});

describe('passes and caches (RUN-20, XC-33)', () => {
  const globFiles = {
    'scripts/train.py': 'print(1)',
    'data/a.csv': 'x\n1',
    'data/b.csv': 'x\n2',
    '.venv/lib/m.py': 'x=1',
  };
  const globbed = producer({ inputs: ['data/*.csv', 'scripts/train.py'] });

  it('testInputsHashesInsideAPassEqualTheHashesOutsideIt', async () => {
    const { service } = inMemory(globFiles);
    const v1 = await service.inputsHashV1(globbed);
    const v2 = await service.inputsHash(globbed);
    const legacy = await service.legacyInputsHashes(globbed);
    const inPass = await service.inPass(async () => ({
      v1: await service.inputsHashV1(globbed),
      v2: await service.inputsHash(globbed),
      legacy: await service.legacyInputsHashes(globbed),
    }));
    expect(inPass).toEqual({ v1, v2, legacy });
  });

  it('testAPassSeesAFileAddedAfterThePreviousPass', async () => {
    const { service, platform } = inMemory({ 'data/a.csv': 'x\n1' });
    const p = producer({ script: '', inputs: ['data/*.csv'] });
    const before = await service.inPass(() => service.inputsHashV1(p));
    platform.fs.setFile(`${ROOT}/data/b.csv`, 'x\n2');
    expect(await service.inPass(() => service.inputsHashV1(p))).not.toBe(before);
  });

  it('walks the project once inside a pass and once per hash outside it', async () => {
    const fs = new InMemoryFileSystem(
      Object.fromEntries(Object.entries(globFiles).map(([k, v]) => [`${ROOT}/${k}`, v])),
    );
    fs.setFile(`${ROOT}/.keep`, '');
    const reads: string[] = [];
    const counting = new Proxy(fs, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if (prop === 'readDir' && typeof value === 'function') {
          return (p: string) => {
            reads.push(p);
            return (value as FileSystem['readDir']).call(target, p);
          };
        }
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    const { workspace } = createTestWorkspace({
      root: ROOT,
      platform: { fs: counting },
      registrations: [registerRunFormatServices],
    });
    const service = workspace.get(FingerprintDetailsKey);
    await service.inputsHash(globbed);
    await service.inputsHash(globbed);
    const outside = reads.filter((p) => p === ROOT).length;
    expect(outside).toBe(2);
    reads.length = 0;
    await service.inPass(async () => {
      await service.inputsHash(globbed);
      await service.inputsHashV1(globbed);
      await service.inPass(() => service.inputsHash(globbed));
    });
    expect(reads.filter((p) => p === ROOT)).toHaveLength(1);
  });

  it('computes concurrent hashes inside one pass with one walk', async () => {
    const { service } = inMemory(globFiles);
    const hashes = await service.inPass(() =>
      Promise.all(Array.from({ length: 8 }, () => service.inputsHash(globbed))),
    );
    expect(new Set(hashes).size).toBe(1);
  });

  it('keeps hashes equal when a pass drops its cache above 20000 entries', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 20_050; i++) files[`data/f${i}.csv`] = `row ${i}`;
    const { service } = inMemory(files);
    const p = producer({ script: '', inputs: ['data/*.csv'] });
    const first = await service.inPass(() => service.inputsHash(p));
    const second = await service.inPass(() => service.inputsHash(p));
    expect(second).toBe(first);
  }, 30_000);
});

describe('hash cache and the racy window (RUN-20) on disk', () => {
  const projects = useTempProjects();

  async function diskService(root: string) {
    const fs = new CountingFileSystem();
    const { workspace } = createTestWorkspace({
      root,
      platform: { fs, clock: new SystemClock() },
      registrations: [registerRunFormatServices],
    });
    return { service: workspace.get(FingerprintDetailsKey), fs };
  }

  class CountingFileSystem extends NodeFileSystem {
    readonly reads: string[] = [];
    override readFile(file: string): Promise<Uint8Array> {
      this.reads.push(file);
      return super.readFile(file);
    }
  }

  const p = producer({ interpreter: '/nope/python', script: 'in.txt', inputs: [] });

  it('serves a file written 5 s ago from the cache and rehashes one written 100 ms ago', async () => {
    const project = await projects.create();
    const file = path.join(project.dir, 'in.txt');
    await writeFile(file, 'one');
    const old = (Date.now() - 5000) / 1000;
    await utimes(file, old, old);
    const { service, fs } = await diskService(project.dir);
    await service.inputsHash(p);
    await service.inputsHash(p);
    expect(fs.reads.filter((f) => f === file)).toHaveLength(1);

    const fresh = await projects.create();
    const recent = path.join(fresh.dir, 'in.txt');
    await writeFile(recent, 'one');
    const second = await diskService(fresh.dir);
    await second.service.inputsHash(p);
    await second.service.inputsHash(p);
    expect(second.fs.reads.filter((f) => f === recent)).toHaveLength(2);
  });

  it('rehashes a file rewritten with the same size and the same modification time within the window', async () => {
    const project = await projects.create();
    const file = path.join(project.dir, 'in.txt');
    await writeFile(file, 'aaaa');
    const { service } = await diskService(project.dir);
    const first = await service.inputsHash(p);
    const stamp = new Date(Date.now() - 50);
    await utimes(file, stamp, stamp);
    const before = await service.inputsHash(p);
    await writeFile(file, 'bbbb');
    await utimes(file, stamp, stamp);
    const after = await service.inputsHash(p);
    expect(after).not.toBe(before);
    expect(first).not.toBe(after);
  });

  it('invalidateCache forgets cached hashes', async () => {
    const project = await projects.create();
    const file = path.join(project.dir, 'in.txt');
    await writeFile(file, 'one');
    const old = (Date.now() - 10_000) / 1000;
    await utimes(file, old, old);
    const { service, fs } = await diskService(project.dir);
    await service.inputsHash(p);
    service.invalidateCache();
    await service.inputsHash(p);
    expect(fs.reads.filter((f) => f === file)).toHaveLength(2);
  });

  it('hashes with unicode and spaces in the project path', async () => {
    const project = await projects.create(undefined, { hostileName: true });
    await writeFile(path.join(project.dir, 'in.txt'), 'one');
    const { service } = await diskService(project.dir);
    expect(await service.inputsHash(p)).toMatch(/^sha256:/);
  });
});
