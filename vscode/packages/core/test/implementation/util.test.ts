import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeFileSystem } from '../../src';
import { canonicalPath, isInside, isoSeconds, newJobId } from '../../src/implementation/util';
import { ManualClock } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const temp = useTempProjects();

describe('helpers of the implementation flow', () => {
  it('isoSeconds is UTC, whole seconds, with a trailing Z', () => {
    const clock = new ManualClock();
    expect(isoSeconds(clock)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    const fixed = { ...clock, now: () => Date.UTC(2026, 9, 31, 9, 5, 7, 999) };
    expect(isoSeconds(fixed as never)).toBe('2026-10-31T09:05:07Z');
  });

  it('newJobId is role, local time and six hex characters', () => {
    const local = new Date(2026, 9, 31, 9, 5, 7);
    const clock = { now: () => local.getTime() } as never;
    expect(newJobId('implement', clock)).toMatch(/^implement-20261031T090507-[0-9a-f]{6}$/);
    expect(newJobId('implement', clock)).not.toBe(newJobId('implement', clock));
  });

  it('isInside compares path segments, not text prefixes', () => {
    const sep = path.sep;
    const p = (...s: string[]) => path.resolve(sep, ...s);
    expect(isInside(p('a', 'b'), p('a', 'b'))).toBe(true);
    expect(isInside(p('a', 'b', 'c'), p('a', 'b'))).toBe(true);
    expect(isInside(p('a', 'bc'), p('a', 'b'))).toBe(false);
    expect(isInside(p('a'), p('a', 'b'))).toBe(false);
    expect(isInside(p('x'), p('a', 'b'))).toBe(false);
    expect(isInside(p('a', '..b'), p('a'))).toBe(true);
  });

  it('canonicalPath resolves links as far as the path exists and keeps the rest', async () => {
    const fs = new NodeFileSystem();
    const dir = (await temp.create()).dir;
    const real = path.join(dir, 'real');
    await mkdir(real);
    try {
      await symlink(real, path.join(dir, 'link'), 'dir');
    } catch {
      return;
    }
    expect(await canonicalPath(fs, path.join(dir, 'link', 'not', 'yet'))).toBe(
      path.join(await fs.realpath(real), 'not', 'yet'),
    );
    expect(await canonicalPath(fs, path.join(dir, 'link'))).toBe(await fs.realpath(real));
    expect(await canonicalPath(fs, path.join(dir, 'link', '..', 'real'))).toBe(
      await fs.realpath(real),
    );
  });
});
