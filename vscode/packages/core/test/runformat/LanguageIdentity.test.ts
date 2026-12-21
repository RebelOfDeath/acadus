/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- the shared fixtures are untyped JSON */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fixturePath } from '@acadus/test-fixtures';
import { describe, expect, it } from 'vitest';
import type { ProcessResult, ProcessSpec } from '../../src/contracts';
import type { Producer } from '../../src/model/provenance';
import {
  FingerprintDetailsKey,
  identityString,
  identityValue,
  InterpreterLocatorKey,
  languageSpec,
  parseLanguageVersion,
  pythonLines,
  registerRunFormatServices,
  toolchainLine,
} from '../../src/runformat';
import { createTestWorkspace, FakeProcessRunner } from '../../src/testing';

const ROOT = '/project';
const PYTHON = '/py/bin/python3';

const fixture = JSON.parse(
  readFileSync(path.join(fixturePath('acadus-exp-identity'), 'cases.json'), 'utf8'),
) as { cases: Record<string, any>[] };

/** Answers like {@link FakeProcessRunner}, and reports a probe marked `timed_out` as killed by its timeout. */
class ProbeRunner extends FakeProcessRunner {
  constructor(private readonly timedOut: ReadonlySet<string>) {
    super();
  }

  override run(spec: ProcessSpec): Promise<ProcessResult> {
    if (!this.timedOut.has(JSON.stringify(spec.argv))) return super.run(spec);
    this.calls.push(spec);
    return Promise.resolve({
      exitCode: null,
      signal: 'SIGKILL',
      stdout: 'R scripting front-end version 4.4.1 (never read)',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: true,
      cancelled: false,
      durationMs: 0,
    });
  }
}

function producerOf(c: Record<string, any>): Producer {
  const run: Record<string, any> =
    c.kind === 'command'
      ? { kind: 'command', argv: ['./build-and-run.sh'], ...c.run }
      : { kind: c.kind, script: 'analysis/run.x', ...c.run };
  return {
    id: 'p',
    script: c.kind === 'command' ? '' : 'analysis/run.x',
    interpreter: 'project',
    inputs: [],
    artifacts: [],
    args: [],
    env: {},
    tests: [],
    run,
  };
}

function workspaceFor(c: Record<string, any>) {
  const process = new ProbeRunner(
    new Set((c.probes as any[]).filter((p) => p.timed_out).map((p) => JSON.stringify(p.argv))),
  );
  for (const p of c.probes) {
    if (p.timed_out) continue;
    process.when(
      p.argv,
      p.start_error
        ? { startError: { code: 'ENOENT', message: 'not found' } }
        : { exitCode: p.exit_code, stdout: p.stdout, stderr: p.stderr },
    );
  }
  if (c.python_version !== null && c.python_version !== undefined) {
    process.when([PYTHON, '--version'], { stdout: `Python ${c.python_version}\n` });
  }
  const files: Record<string, string> = { [PYTHON]: '#!/bin/sh' };
  for (const [name, spec] of Object.entries<any>(c.files)) files[`${ROOT}/${name}`] = spec.text;
  const { workspace } = createTestWorkspace({
    root: ROOT,
    files,
    platform: { process },
    registrations: [
      registerRunFormatServices,
      (registry) =>
        registry.register(InterpreterLocatorKey, () => ({ locate: () => Promise.resolve(PYTHON) })),
    ],
  });
  return { service: workspace.get(FingerprintDetailsKey), process };
}

describe('environment identity of the language kinds and toolchains, as acadus-exp records it', () => {
  it('has the shared cases', () => {
    expect(fixture.cases.length).toBeGreaterThan(20);
  });

  for (const c of fixture.cases) {
    it(c.name, async () => {
      const { service } = workspaceFor(c);
      const identity = await service.environmentIdentityFor(producerOf(c));
      expect(identity.kind).toBe('bare');
      expect(identity.identity).toBe(c.expect.identity);
      expect(identity.details !== undefined && identity.details !== null).toBe(c.expect.problem);
    });
  }
});

describe('probing the language and toolchain commands', () => {
  const rCase = () => fixture.cases.find((c) => c.name === 'r-with-renv-lock')!;
  const toolchainCase = () => fixture.cases.find((c) => c.name === 'command-toolchain-rust')!;

  it('runs each command once per session', async () => {
    const { service, process } = workspaceFor(rCase());
    const p = producerOf(rCase());
    await service.environmentIdentityFor(p);
    await service.environmentIdentityFor(p);
    await service.environmentIdentityFor({ ...p, id: 'other' });
    expect(process.callsTo('Rscript')).toHaveLength(1);
    const tools = workspaceFor(toolchainCase());
    const t = producerOf(toolchainCase());
    await tools.service.environmentIdentityFor(t);
    await tools.service.environmentIdentityFor(t);
    expect(tools.process.callsTo('cargo')).toHaveLength(1);
    expect(tools.process.callsTo('rustc')).toHaveLength(1);
  });

  it('runs them in the producer working directory with a time limit', async () => {
    const { service, process } = workspaceFor(rCase());
    await service.environmentIdentityFor({ ...producerOf(rCase()), cwd: 'analysis' });
    const call = process.callsTo('Rscript')[0]!;
    expect(call.cwd).toBe(`${ROOT}/analysis`);
    expect(call.timeoutMs).toBe(300_000);
    const matlab = fixture.cases.find((c) => c.name === 'matlab-last-line')!;
    const m = workspaceFor(matlab);
    await m.service.environmentIdentityFor(producerOf(matlab));
    expect(m.process.callsTo('matlab')[0]!.timeoutMs).toBe(900_000);
  });

  it('does not probe Stata, and a Python producer keeps its identity', async () => {
    const stata = fixture.cases.find((c) => c.name === 'stata-declared-version')!;
    const s = workspaceFor(stata);
    await s.service.environmentIdentityFor(producerOf(stata));
    expect(s.process.calls).toHaveLength(0);
    const py = workspaceFor({ files: {}, probes: [], python_version: '3.12.4' });
    const python = { ...producerOf(rCase()), run: null, script: 'a.py' };
    expect((await py.service.environmentIdentityFor(python)).identity).toBe('python=3.12.4');
    const command = { ...python, run: { kind: 'command', argv: ['make'] } };
    expect((await py.service.environmentIdentityFor(command)).identity).toBe('python=3.12.4');
    const empty = { ...command, run: { kind: 'command', argv: ['make'], toolchain: [] } };
    expect((await py.service.environmentIdentityFor(empty)).identity).toBe('python=3.12.4');
  });

  it('a change of the language version or lock file changes the inputs hash', async () => {
    const a = workspaceFor(rCase());
    const other = {
      ...rCase(),
      probes: [
        {
          argv: ['Rscript', '--version'],
          exit_code: 0,
          stdout: 'R scripting front-end version 4.5.0 (2025-04-11)\n',
          stderr: '',
        },
      ],
    };
    const b = workspaceFor(other);
    const p = producerOf(rCase());
    expect(await a.service.inputsHash(p)).not.toBe(await b.service.inputsHash(p));
  });
});

describe('the text rules of Python that the identity follows', () => {
  it('collapses whitespace as str.split does', () => {
    expect(identityValue('a\u00a0 b\t\u2003c;d\x1ce')).toBe('a b c_d e');
    expect(identityValue('\ufeffx')).toBe('\ufeffx');
  });

  it('splits lines as str.splitlines does', () => {
    expect(pythonLines('a\r\nb\u2028c\x85d\n')).toEqual(['a', 'b', 'c', 'd']);
    expect(pythonLines('')).toEqual([]);
    expect(toolchainLine('\n \u00a0\n', 'x\n')).toBe('x');
    expect(toolchainLine('', ' \n')).toBeUndefined();
  });

  it('sorts keys as text', () => {
    expect(identityString({ tool2: 'b', python: 'p', tool10: 'a', lock: 'l' })).toBe(
      'lock=l;python=p;tool10=a;tool2=b',
    );
  });

  it('reads the version as the Python pattern does', () => {
    const r = languageSpec('r')!;
    expect(parseLanguageVersion(r, 'R scripting front-end version 4.4.1 (2024-06-14)\n')).toBe(
      '4.4.1',
    );
    expect(parseLanguageVersion(r, 'wrapperversion 1.2\n')).toBeUndefined();
    expect(parseLanguageVersion(r, 'version 4\n')).toBeUndefined();
    expect(parseLanguageVersion(r, 'a version\n9.1.2-x y')).toBe('9.1.2-x');
    expect(parseLanguageVersion(languageSpec('matlab')!, '\n first \n last \n\n')).toBe('last');
  });
});
