import { describe, expect, it } from 'vitest';
import { explainFreshness, freshnessInputPaths, hashPrefix } from '../../../src/forms/freshness';
import { classifyPreview, previewText } from '../../../src/forms/preview';
import { aboutContent } from '../../../src/forms/about';
import {
  formatTargetCheck,
  invalidTargetsLine,
  preselectTarget,
  shouldAskForTarget,
  targetCheckStatus,
  type TargetInfo,
  type TargetList,
} from '../../../src/forms/targets';
import { zoteroRows } from '../../../src/forms/zoteroSearch';

describe('classifyPreview (SUP-02)', () => {
  const present = (...paths: string[]) => async (path: string) => paths.includes(path);

  it('sorts paths by what the folder already has', async () => {
    const preview = await classifyPreview(
      ['.acadus/', '.acadus/manifest.yaml', 'CLAUDE.md (appended)', 'scripts/', 'paper/main.tex'],
      present('CLAUDE.md', 'scripts'),
    );
    expect(preview).toEqual({
      create: ['.acadus/', '.acadus/manifest.yaml', 'paper/main.tex'],
      extend: ['CLAUDE.md'],
      keep: ['scripts/'],
    });
  });

  it('checks a folder without its trailing slash', async () => {
    const seen: string[] = [];
    await classifyPreview(['data/'], async (path) => {
      seen.push(path);
      return true;
    });
    expect(seen).toEqual(['data']);
  });

  it('creates an appended path that does not exist and keeps an existing plain path', async () => {
    const preview = await classifyPreview(['requirements.txt (appended)', '.gitignore'], present('.gitignore'));
    expect(preview).toEqual({ create: ['requirements.txt'], extend: [], keep: ['.gitignore'] });
  });

  it('lists a repeated entry once', async () => {
    const preview = await classifyPreview(['a', 'a', 'b'], async () => false);
    expect(preview.create).toEqual(['a', 'b']);
  });

  it('gives empty groups for an empty dry run', async () => {
    expect(await classifyPreview([], async () => true)).toEqual({ create: [], extend: [], keep: [] });
  });

  it('prints the three groups as the plugin does', () => {
    expect(previewText({ create: ['a'], extend: ['b'], keep: ['c'] })).toBe(
      'Will create:\n  + a\nWill add a section to:\n  ~ b\nAlready there, left as it is:\n  = c',
    );
    expect(previewText({ create: [], extend: [], keep: ['c'] })).toBe('Already there, left as it is:\n  = c');
  });
});

describe('explainFreshness (PRV-33)', () => {
  const base = {
    producerId: 'train',
    artifacts: [
      { id: 'acc', reason: 'INPUT_CHANGED' as const },
      { id: 'fig_loss', reason: 'NONE' as const },
    ],
    version: 2,
    supported: true,
    inputsMatch: false,
    recordedInputsHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    currentInputsHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    inputs: [
      { path: 'scripts/train.py', hash: 'sha256:0123456789abcdef0123456789' },
      { path: 'data/x.csv', hash: 'missing' },
    ],
  };

  it('lists a line per artifact, a blank line, then the changed inputs hash with 20 character prefixes', () => {
    const view = explainFreshness(base);
    expect(view.text).toBe(
      'acc: Input changed\nfig_loss: fresh\n\nInputs hash CHANGED (fingerprint version 2)\n  Recorded: sha256:aaaaaaaaaaaaa…\n  Current:  sha256:bbbbbbbbbbbbb…',
    );
    expect(view.inputs).toEqual([
      { path: 'scripts/train.py', hash: 'sha256:0123456789abc…' },
      { path: 'data/x.csv', hash: 'missing…' },
    ]);
  });

  it('says MATCH for a fresh producer', () => {
    expect(explainFreshness({ ...base, inputsMatch: true }).text).toContain('Inputs hash: MATCH (fingerprint version 2)');
  });

  it('explains a fingerprint from a newer Acadus instead of comparing hashes', () => {
    const view = explainFreshness({ ...base, version: 9, supported: false });
    expect(view.text).toContain('fingerprint version 9) and cannot be checked here');
    expect(view.text).not.toContain('MATCH');
    expect(view.text).not.toContain('CHANGED');
  });

  it('shows only the inputs line for a producer without artifacts', () => {
    const view = explainFreshness({ ...base, artifacts: [], inputsMatch: true });
    expect(view.text).toBe('Inputs hash: MATCH (fingerprint version 2)');
  });

  it('cuts a hash by characters of the text', () => {
    expect(hashPrefix('abc')).toBe('abc…');
    expect(hashPrefix('x'.repeat(30))).toBe(`${'x'.repeat(20)}…`);
  });

  it('lists non-glob inputs and the script, sorted, with the script added once', () => {
    expect(
      freshnessInputPaths({ inputs: ['data/*.csv', 'b.py', 'a/[x].txt', 'data/z.csv', 'data/a.csv'], script: 'train.py' }),
    ).toEqual(['b.py', 'data/a.csv', 'data/z.csv', 'train.py']);
    expect(freshnessInputPaths({ inputs: ['train.py'], script: 'train.py' })).toEqual(['train.py']);
    expect(freshnessInputPaths({ inputs: [], script: '' })).toEqual([]);
  });
});

describe('target picker (RUN-36)', () => {
  const target = (name: string, extra: Partial<TargetInfo> = {}): TargetInfo => ({
    name,
    valid: true,
    isDefault: false,
    implicit: false,
    summary: `${name} summary`,
    problems: [],
    ...extra,
  });
  const local = target('local', { isDefault: true, implicit: true });
  const gpu = target('gpu');
  const bad = target('slurm', { valid: false, problems: ['no partition'] });
  const list: TargetList = { targets: [local, gpu, bad], preselected: local, error: null };

  it('prefers the last choice, then the manifest, then the default', () => {
    expect(preselectTarget(list, 'gpu', 'local')).toBe(gpu);
    expect(preselectTarget(list, undefined, 'gpu')).toBe(gpu);
    expect(preselectTarget(list, undefined, undefined)).toBe(local);
  });

  it('skips remembered names that are gone or invalid', () => {
    expect(preselectTarget(list, 'slurm', 'gone')).toBe(local);
  });

  it('asks only for acadus-exp with more than one valid target and no error', () => {
    expect(shouldAskForTarget('acadus-exp', list)).toBe(true);
    expect(shouldAskForTarget('built-in', list)).toBe(false);
    expect(shouldAskForTarget('acadus-exp', { ...list, targets: [local, bad] })).toBe(false);
    expect(shouldAskForTarget('acadus-exp', { ...list, error: 'broken' })).toBe(false);
  });

  it('names the targets that are not offered', () => {
    expect(invalidTargetsLine(list)).toBe('Not offered, invalid: slurm (no partition)');
    expect(invalidTargetsLine({ ...list, targets: [local] })).toBeUndefined();
    expect(invalidTargetsLine({ ...list, targets: [target('a', { valid: false }), bad] })).toBe(
      'Not offered, invalid: a; slurm (no partition)',
    );
  });

  it('formats check results and their status line', () => {
    const ok = { ok: true, error: null, failed: 0, target: 'gpu', checks: [{ status: 'ok', check: 'ssh', message: 'reachable' }] };
    expect(formatTargetCheck(ok)).toBe('[ok] ssh: reachable');
    expect(targetCheckStatus(ok)).toBe('All checks passed.');
    const failed = { ...ok, ok: false, failed: 2 };
    expect(targetCheckStatus(failed)).toBe('2 check(s) failed.');
    expect(targetCheckStatus({ ...ok, ok: false, error: 'no acadus-exp' })).toBe('The check did not run.');
    expect(formatTargetCheck({ ...ok, error: 'no acadus-exp' })).toBe('no acadus-exp');
    expect(formatTargetCheck({ ...ok, checks: [] })).toBe('No checks were reported.');
  });
});

describe('about', () => {
  it('has the version in the heading and the plugin texts', () => {
    const content = aboutContent('0.1.0');
    expect(content.heading).toBe('Acadus 0.1.0');
    expect(content.detail).toContain('Keeps a manuscript in sync with the code and data that produced it');
    expect(content.detail).toContain('no dedicated support team');
    expect(content.detail).toContain('#acadus-plugin-support');
  });
});

describe('zoteroRows', () => {
  const library = { id: '0', name: 'My Library', isGroup: false };
  it('maps items and reports an error or an empty result as a message', () => {
    const item = { key: 'AB12', itemType: 'journalArticle', title: 'A Paper', creatorSummary: 'Lovelace', date: '2024', doi: '10.1/x', library };
    const { rows } = zoteroRows({ items: [item] });
    expect(rows[0]).toMatchObject({ label: 'A Paper', description: 'Lovelace, 2024', key: '0:AB12' });
    expect(rows[0]?.detail).toContain('doi:10.1/x');
    expect(zoteroRows({ items: [], error: 'HTTP 403' })).toEqual({ rows: [], message: 'HTTP 403' });
    expect(zoteroRows({ items: [] })).toEqual({ rows: [], message: 'No matching items.' });
    expect(zoteroRows({ items: [{ ...item, title: '' }] }).rows[0]?.label).toBe('(untitled)');
  });
});
