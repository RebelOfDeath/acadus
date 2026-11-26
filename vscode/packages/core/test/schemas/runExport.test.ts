import { describe, expect, it } from 'vitest';
import { runExportSchema, safeParse } from '../../src/schemas';
import { jsonCases } from './helpers';

const cases = jsonCases('run-format', 'exports');
const exported = cases.filter(([, fixture]) => 'export' in (fixture['expect'] as object));
const refused = cases.filter(([, fixture]) => 'refused' in (fixture['expect'] as object));

describe('acadus-run exports of acadus-exp (copied by the plugin)', () => {
  it('has both kinds of cases', () => {
    expect(exported.length).toBeGreaterThan(5);
    expect(refused.length).toBeGreaterThan(5);
  });

  it.each(exported)('%s: the expected export passes the schema', (_name, fixture) => {
    const expected = (fixture['expect'] as { export: unknown }).export;
    const outcome = safeParse(runExportSchema, expected);
    expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  });

  it('keeps unknown keys', () => {
    const [, fixture] = exported[0] ?? [];
    const expected = (fixture as { expect: { export: Record<string, unknown> } }).expect.export;
    const outcome = safeParse(runExportSchema, { ...expected, future_key: 1 });
    expect(outcome.ok && (outcome.value as Record<string, unknown>)['future_key']).toBe(1);
  });
});

describe('export shape limits', () => {
  const minimal = {
    format: 'acadus-run/2',
    project: 'demo',
    producer: { id: 'train' },
    run: { run_id: 'train-2026-10-31T10-00-00-001' },
    fingerprint: { inputsHash: 'sha256:aa', producedAtCommit: null },
  };

  it('accepts the smallest export and the older format', () => {
    expect(safeParse(runExportSchema, minimal).ok).toBe(true);
    expect(safeParse(runExportSchema, { ...minimal, format: 'acadus-run/1' }).ok).toBe(true);
  });

  it('refuses another format, a bad project name, a bad run id', () => {
    expect(safeParse(runExportSchema, { ...minimal, format: 'acadus-run/3' }).ok).toBe(false);
    const badProject = safeParse(runExportSchema, { ...minimal, project: 'my paper' });
    expect(!badProject.ok && badProject.issues[0]).toMatch(/^project: /);
    const badRun = safeParse(runExportSchema, { ...minimal, run: { run_id: '-x' } });
    expect(!badRun.ok && badRun.issues[0]).toMatch(/^run\.run_id: /);
  });

  it('needs the fingerprint keys inputsHash and producedAtCommit; the commit may be null but not short', () => {
    expect(safeParse(runExportSchema, { ...minimal, fingerprint: { inputsHash: 'x' } }).ok).toBe(
      false,
    );
    expect(
      safeParse(runExportSchema, {
        ...minimal,
        fingerprint: { inputsHash: 'x', producedAtCommit: 'abc123' },
      }).ok,
    ).toBe(false);
  });

  it('refuses more than 200 artifacts', () => {
    const artifacts = Array.from({ length: 201 }, (_, i) => ({
      id: `a${i}`,
      kind: 'figure',
      path: `f${i}.png`,
    }));
    expect(
      safeParse(runExportSchema, { ...minimal, producer: { id: 'train', artifacts } }).ok,
    ).toBe(false);
  });
});
