import { describe, expect, it } from 'vitest';
import { logFileOf, runIdOf } from '../../../src/run/runLogs';
import { shouldCompileAtStartup } from '../../../src/latex/startupCompile';

describe('logFileOf', () => {
  it('prefers stderr and falls back to stdout', () => {
    expect(logFileOf({ stdout_file: 'r.out', stderr_file: 'r.err' })).toBe('r.err');
    expect(logFileOf({ stdout_file: 'r.out' })).toBe('r.out');
    expect(logFileOf({ stdout_file: 'r.out', stderr_file: '' })).toBe('r.out');
  });

  it('refuses names that leave the runs folder and returns undefined without logs', () => {
    expect(logFileOf({ stderr_file: '../x', stdout_file: 'r.out' })).toBe('r.out');
    expect(logFileOf({ stderr_file: 'a/b.err' })).toBeUndefined();
    expect(logFileOf({ stderr_file: 'a\\b.err' })).toBeUndefined();
    expect(logFileOf({ stderr_file: '..' })).toBeUndefined();
    expect(logFileOf({})).toBeUndefined();
  });
});

describe('runIdOf', () => {
  it('reads a string or the runId of a view item', () => {
    expect(runIdOf('train-2026')).toBe('train-2026');
    expect(runIdOf({ runId: 'r1' })).toBe('r1');
    expect(runIdOf({ runId: '' })).toBeUndefined();
    expect(runIdOf(undefined)).toBeUndefined();
    expect(runIdOf(5)).toBeUndefined();
  });
});

describe('shouldCompileAtStartup (XC-51)', () => {
  const base = { mode: 'notify' as const, hasCompiledPdf: false, engineAvailable: true };
  it('compiles when the PDF is missing and an engine exists', () => {
    expect(shouldCompileAtStartup(base).compile).toBe(true);
    expect(shouldCompileAtStartup({ ...base, mode: 'auto' }).compile).toBe(true);
  });
  it('does not compile with the PDF present, without an engine, or with sync off', () => {
    expect(shouldCompileAtStartup({ ...base, hasCompiledPdf: true })).toMatchObject({
      compile: false,
    });
    expect(shouldCompileAtStartup({ ...base, engineAvailable: false }).reason).toMatch(/engine/);
    expect(shouldCompileAtStartup({ ...base, mode: 'off' }).reason).toMatch(/off/);
  });
});
