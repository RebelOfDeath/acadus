import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { NodeFileSystem } from '../../src/node';
import { FakeProcessRunner } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { BiberThinCopy, type BiberThinCopyHooks, pathWithFirst } from '../../src/latex';

const projects = useTempProjects();

const FAT = Uint8Array.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2]);
const THIN_MACHO = Uint8Array.from([0xcf, 0xfa, 0xed, 0xfe]);

interface Setup {
  scratch: string;
  universalBiber: string;
  runner: FakeProcessRunner;
  commands: string[][];
  copy(overrides?: {
    osName?: string;
    osArch?: string;
    biber?: string | undefined | null;
    versionExit?: number;
    hooks?: Partial<BiberThinCopyHooks>;
  }): BiberThinCopy;
}

async function setup(): Promise<Setup> {
  const project = await projects.create();
  const scratch = project.dir;
  const universalBiber = path.join(scratch, 'texbin', 'biber');
  await mkdir(path.dirname(universalBiber), { recursive: true });
  await writeFile(universalBiber, FAT);
  await chmod(universalBiber, 0o755);
  const commands: string[][] = [];
  const state = { versionExit: 0 };
  const runner = new FakeProcessRunner();
  // A fake lipo that writes the requested output, and a thin biber that answers `--version`.
  runner.when(
    (spec) => spec.argv[0] === '/usr/bin/lipo',
    async (spec) => {
      commands.push([...spec.argv]);
      const out = spec.argv[spec.argv.indexOf('-output') + 1] as string;
      await writeFile(out, 'thin');
      await chmod(out, 0o755);
      return { exitCode: 0 };
    },
  );
  runner.when(
    (spec) => spec.argv[0] !== '/usr/bin/lipo',
    (spec) => {
      commands.push([...spec.argv]);
      return state.versionExit === 0
        ? { exitCode: 0, stdout: 'biber version: 2.21' }
        : { exitCode: state.versionExit, stderr: 'Segmentation fault' };
    },
  );
  const fs = new NodeFileSystem();
  return {
    scratch,
    universalBiber,
    runner,
    commands,
    copy: (overrides = {}) => {
      state.versionExit = overrides.versionExit ?? 0;
      return new BiberThinCopy({
        fs,
        process: runner,
        env: { platform: 'darwin', arch: 'arm64', homeDir: scratch },
        osName: overrides.osName ?? 'Mac OS X',
        osArch: overrides.osArch ?? 'aarch64',
        cacheRoot: path.join(scratch, 'cache'),
        locateBiber: () =>
          Promise.resolve(
            overrides.biber === null ? undefined : (overrides.biber ?? universalBiber),
          ),
        hooks: overrides.hooks && {
          readHeader: async () => undefined,
          isExecutable: async () => false,
          makeExecutable: async () => undefined,
          ...overrides.hooks,
        },
      });
    },
  };
}

let ctx: Setup;
beforeEach(async () => {
  ctx = await setup();
});

describe('BiberThinCopyTest (ported, MAN-44, XC-66, DSK-45)', () => {
  it('testMakesAndVerifiesAThinCopyOfTheNativeSlice', async () => {
    const outcome = await ctx.copy().prepare('ignored');
    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') return;
    expect(await readdir(outcome.dir)).toEqual(['biber']);
    expect(ctx.commands[0]!.slice(0, 4)).toEqual([
      '/usr/bin/lipo',
      ctx.universalBiber,
      '-thin',
      'arm64',
    ]);
    expect(ctx.commands[1]![0]!.startsWith(outcome.dir)).toBe(true);
    expect(ctx.commands[1]![1]).toBe('--version');
    // The key is the first 16 hex digits of SHA-256, and the folder sits under the cache root.
    expect(path.relative(path.join(ctx.scratch, 'cache'), outcome.dir)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('testAnExistingCopyIsReusedWithoutRunningAnything', async () => {
    const first = await ctx.copy().prepare(undefined);
    expect(first.kind).toBe('ready');
    if (first.kind !== 'ready') return;
    ctx.commands.length = 0;
    expect(await ctx.copy().existingCopy(undefined)).toBe(first.dir);
    expect(await ctx.copy().prepare(undefined)).toEqual({ kind: 'ready', dir: first.dir });
    expect(ctx.commands).toEqual([]);
  });

  it('testIntelMacsGetTheX8664Slice', async () => {
    await ctx.copy({ osArch: 'x86_64' }).prepare(undefined);
    expect(ctx.commands[0]![3]).toBe('x86_64');
  });

  it('testABrokenThinCopyIsNotCached', async () => {
    const outcome = await ctx.copy({ versionExit: 139 }).prepare(undefined);
    expect(outcome.kind).toBe('unavailable');
    expect(outcome.kind === 'unavailable' && outcome.reason).toContain('Segmentation fault');
    expect(await ctx.copy().existingCopy(undefined)).toBeUndefined();
    // No temporary file is left behind.
    const dirs = await readdir(path.join(ctx.scratch, 'cache'));
    for (const dir of dirs) expect(await readdir(path.join(ctx.scratch, 'cache', dir))).toEqual([]);
  });

  it('testNothingHappensOffMacOs', async () => {
    for (const osName of ['Linux', 'Windows 11']) {
      expect(await ctx.copy({ osName }).existingCopy(undefined)).toBeUndefined();
      expect((await ctx.copy({ osName }).prepare(undefined)).kind).toBe('unavailable');
    }
    expect(ctx.commands).toEqual([]);
  });

  it('testANonUniversalBiberIsLeftAlone', async () => {
    const thin = path.join(ctx.scratch, 'thin', 'biber');
    await mkdir(path.dirname(thin), { recursive: true });
    await writeFile(thin, THIN_MACHO);
    await chmod(thin, 0o755);
    expect(await ctx.copy({ biber: thin }).existingCopy(undefined)).toBeUndefined();
    expect((await ctx.copy({ biber: thin }).prepare(undefined)).kind).toBe('unavailable');
    expect(ctx.commands).toEqual([]);
  });

  it('testFindOnPathResolvesTheFirstExecutableBiber', async () => {
    const real = await import('node:fs/promises').then((m) => m.realpath(ctx.universalBiber));
    const emptyDir = path.join(ctx.scratch, 'empty');
    await mkdir(emptyDir);
    const fs = new NodeFileSystem();
    // The default locator, with a PATH made of an empty folder and the folder of biber.
    const outcome = await new BiberThinCopy({
      fs,
      process: ctx.runner,
      env: { platform: 'darwin', arch: 'arm64', homeDir: ctx.scratch },
      osName: 'Mac OS X',
      osArch: 'aarch64',
      cacheRoot: path.join(ctx.scratch, 'cache'),
    }).prepare([emptyDir, path.dirname(ctx.universalBiber)].join(path.delimiter));
    expect(outcome.kind).toBe('ready');
    expect(ctx.commands[0]![1]).toBe(real);
    const none = await new BiberThinCopy({
      fs,
      process: ctx.runner,
      env: { platform: 'darwin', arch: 'arm64', homeDir: ctx.scratch },
      osName: 'Mac OS X',
      osArch: 'aarch64',
      cacheRoot: path.join(ctx.scratch, 'cache'),
    }).prepare(emptyDir);
    expect(none).toEqual({ kind: 'unavailable', reason: 'biber is not on PATH' });
  });
});

describe('thin copy edge cases', () => {
  it('an unknown architecture is unavailable', async () => {
    const outcome = await ctx.copy({ osArch: 'riscv64' }).prepare(undefined);
    expect(outcome).toEqual({ kind: 'unavailable', reason: "unknown CPU architecture 'riscv64'" });
    expect(await ctx.copy({ osArch: 'riscv64' }).existingCopy(undefined)).toBeUndefined();
  });

  it('a failing lipo reports its first output line', async () => {
    const runner = new FakeProcessRunner().when(['/usr/bin/lipo', '**'], {
      exitCode: 1,
      stderr: '\n  lipo: input file is not a fat file\nmore',
    });
    const outcome = await new BiberThinCopy({
      fs: new NodeFileSystem(),
      process: runner,
      env: { platform: 'darwin', arch: 'arm64', homeDir: ctx.scratch },
      osName: 'Mac OS X',
      osArch: 'arm64',
      cacheRoot: path.join(ctx.scratch, 'cache'),
      locateBiber: () => Promise.resolve(ctx.universalBiber),
    }).prepare(undefined);
    expect(outcome).toEqual({
      kind: 'unavailable',
      reason: '`lipo -thin arm64` failed: lipo: input file is not a fat file',
    });
  });

  it('a lipo that cannot start is reported', async () => {
    const runner = new FakeProcessRunner();
    const outcome = await new BiberThinCopy({
      fs: new NodeFileSystem(),
      process: runner,
      env: { platform: 'darwin', arch: 'arm64', homeDir: ctx.scratch },
      osName: 'Mac OS X',
      osArch: 'arm64',
      cacheRoot: path.join(ctx.scratch, 'cache'),
      locateBiber: () => Promise.resolve(ctx.universalBiber),
    }).prepare(undefined);
    expect(outcome.kind).toBe('unavailable');
  });

  it('two preparations at once run lipo once', async () => {
    const copy = ctx.copy();
    const [a, b] = await Promise.all([copy.prepare(undefined), copy.prepare(undefined)]);
    expect(a).toEqual(b);
    expect(ctx.commands.filter((c) => c[0] === '/usr/bin/lipo')).toHaveLength(1);
  });

  it('the cache folder depends on size, modification time and architecture, and is the same when nothing changed', async () => {
    const a = await ctx.copy().prepare(undefined);
    const b = await ctx.copy({ osArch: 'x86_64' }).prepare(undefined);
    expect(a.kind === 'ready' && b.kind === 'ready' && a.dir !== b.dir).toBe(true);
    await writeFile(ctx.universalBiber, new Uint8Array([...FAT, 1]));
    const c = await ctx.copy().prepare(undefined);
    expect(c.kind === 'ready' && a.kind === 'ready' && c.dir !== a.dir).toBe(true);
  });

  it('works in a cache path with spaces and unicode', async () => {
    const odd = await projects.create(undefined, { hostileName: true });
    const copy = new BiberThinCopy({
      fs: new NodeFileSystem(),
      process: ctx.runner,
      env: { platform: 'darwin', arch: 'arm64', homeDir: odd.dir },
      osName: 'Mac OS X',
      osArch: 'arm64',
      cacheRoot: path.join(odd.dir, 'Library', 'Caches', 'Acadus', 'biber'),
      locateBiber: () => Promise.resolve(ctx.universalBiber),
    });
    const outcome = await copy.prepare(undefined);
    expect(outcome.kind).toBe('ready');
  });

  it('the default cache folder is the one the plugin uses', async () => {
    const outcome = await new BiberThinCopy({
      fs: new NodeFileSystem(),
      process: ctx.runner,
      env: { platform: 'darwin', arch: 'arm64', homeDir: ctx.scratch },
      locateBiber: () => Promise.resolve(ctx.universalBiber),
    }).prepare(undefined);
    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') return;
    const root = path.join(ctx.scratch, 'Library', 'Caches', 'Acadus', 'biber');
    expect(path.relative(root, outcome.dir)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('pathWithFirst puts the folder first', () => {
    expect(pathWithFirst('/cache/abc', '/usr/bin:/bin', ':')).toBe('/cache/abc:/usr/bin:/bin');
    expect(pathWithFirst('/cache/abc', undefined)).toBe('/cache/abc');
    expect(pathWithFirst('/cache/abc', '')).toBe('/cache/abc');
  });

  it('on a Linux host without overrides the workaround does not apply', () => {
    const copy = new BiberThinCopy({
      fs: new NodeFileSystem(),
      process: ctx.runner,
      env: { platform: 'linux', arch: 'x64', homeDir: '/home/x' },
    });
    expect(copy.appliesToPlatform).toBe(false);
  });
});
