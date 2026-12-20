import { describe, expect, it } from 'vitest';
import { freshnessView } from '../../../src/forms/freshness';
import { classifyPreview, previewText } from '../../../src/forms/preview';
import {
  formatTargetCheck,
  targetCheckLines,
  invalidTargetsLine,
  preselectTarget,
  shouldAskForTarget,
  targetCheckStatus,
  type TargetInfo,
  type TargetList,
} from '../../../src/forms/targets';
import { PAPER_TEMPLATES } from '@acadus/core';
import { DEFAULT_TEMPLATES } from '../../../src/forms/templates';
import { collectionChoices, collectionPath, libraryChoices } from '../../../src/forms/zoteroScope';
import { zoteroRows } from '../../../src/forms/zoteroSearch';

describe('classifyPreview (SUP-02)', () => {
  const present =
    (...paths: string[]) =>
    async (path: string) =>
      paths.includes(path);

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
    const preview = await classifyPreview(
      ['requirements.txt (appended)', '.gitignore'],
      present('.gitignore'),
    );
    expect(preview).toEqual({ create: ['requirements.txt'], extend: [], keep: ['.gitignore'] });
  });

  it('lists a repeated entry once', async () => {
    const preview = await classifyPreview(['a', 'a', 'b'], async () => false);
    expect(preview.create).toEqual(['a', 'b']);
  });

  it('gives empty groups for an empty dry run', async () => {
    expect(await classifyPreview([], async () => true)).toEqual({
      create: [],
      extend: [],
      keep: [],
    });
  });

  it('prints the three groups as the plugin does', () => {
    expect(previewText({ create: ['a'], extend: ['b'], keep: ['c'] })).toBe(
      'Will create:\n  + a\nWill add a section to:\n  ~ b\nAlready there, left as it is:\n  = c',
    );
    expect(previewText({ create: [], extend: [], keep: ['c'] })).toBe(
      'Already there, left as it is:\n  = c',
    );
  });
});

describe('freshnessView (PRV-33)', () => {
  const report = {
    producerId: 'train',
    title: "Acadus: Freshness for 'train'",
    artifacts: [],
    inputsLine: 'Inputs hash: MATCH (fingerprint version 2)',
    summary: 'acc: fresh\n\nInputs hash: MATCH (fingerprint version 2)',
    inputs: [
      { path: 'scripts/train.py', hashPrefix: 'sha256:0123456789abc…' },
      { path: 'data/x.csv', hashPrefix: 'missing' },
    ],
    fingerprintVersion: 2,
    recordedInputsHash: 'a',
    currentInputsHash: 'a',
    inputsHashMatches: true,
    recordedByAnotherEnvironment: false,
    environmentNote: undefined,
    offerRegenerate: false,
  };

  it('shows the summary as the text and the inputs with their prefixes', () => {
    expect(freshnessView(report)).toEqual({
      producerId: 'train',
      text: report.summary,
      inputs: [
        { path: 'scripts/train.py', hash: 'sha256:0123456789abc…' },
        { path: 'data/x.csv', hash: 'missing' },
      ],
    });
  });

  it('offers regeneration when the report does', () => {
    expect(freshnessView({ ...report, offerRegenerate: true }).offerRegenerate).toBe(true);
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
    const ok = {
      ok: true,
      error: null,
      failed: 0,
      target: 'gpu',
      checks: [{ status: 'ok', check: 'ssh', message: 'reachable' }],
    };
    expect(formatTargetCheck(ok)).toBe('[ok] ssh: reachable');
    expect(targetCheckStatus(ok)).toBe('All checks passed.');
    const failed = { ...ok, ok: false, failed: 2 };
    expect(targetCheckStatus(failed)).toBe('2 check(s) failed.');
    expect(targetCheckStatus({ ...ok, ok: false, error: 'no acadus-exp' })).toBe(
      'The check did not run.',
    );
    expect(formatTargetCheck({ ...ok, error: 'no acadus-exp' })).toBe('no acadus-exp');
    expect(formatTargetCheck({ ...ok, checks: [] })).toBe('No checks were reported.');
  });
});

describe('the templates of the forms', () => {
  it('are the templates of the scaffolder, in its order, each with a description and its files', () => {
    expect(DEFAULT_TEMPLATES.map((t) => [t.id, t.name])).toEqual(
      PAPER_TEMPLATES.map((t) => [t.id, t.displayName]),
    );
    for (const template of DEFAULT_TEMPLATES) {
      expect(template.description, template.id).not.toBe('');
      expect(template.files).toEqual([
        ...(PAPER_TEMPLATES.find((t) => t.id === template.id)?.manuscriptFiles ?? []),
      ]);
    }
  });
});

describe('zoteroRows', () => {
  const library = { id: '0', name: 'My Library', isGroup: false };
  it('maps items and reports an error or an empty result as a message', () => {
    const item = {
      key: 'AB12',
      itemType: 'journalArticle',
      title: 'A Paper',
      creatorSummary: 'Lovelace',
      date: '2024',
      doi: '10.1/x',
      library,
    };
    const { rows } = zoteroRows({ items: [item] });
    expect(rows[0]).toMatchObject({
      label: 'A Paper',
      description: 'Lovelace, 2024',
      key: '0:AB12',
    });
    expect(rows[0]?.detail).toContain('doi:10.1/x');
    expect(zoteroRows({ items: [], error: 'HTTP 403' })).toEqual({ rows: [], message: 'HTTP 403' });
    expect(zoteroRows({ items: [] })).toEqual({ rows: [], message: 'No matching items.' });
    expect(zoteroRows({ items: [{ ...item, title: '' }] }).rows[0]?.label).toBe('(untitled)');
  });
});

describe('the lines of a target check (ACT-104)', () => {
  const base = { ok: false, error: null, failed: 1, target: 'gpu' };

  it('gives one line per check with an icon by its status', () => {
    expect(
      targetCheckLines({
        ...base,
        checks: [
          { status: 'ok', check: 'ssh', message: 'reachable' },
          { status: 'warning', check: 'disk', message: 'low' },
          { status: 'failed', check: 'slurm', message: 'no partition' },
          { status: 'skipped', check: 'env', message: 'not run' },
        ],
      }),
    ).toEqual([
      { icon: 'pass', text: 'ssh: reachable' },
      { icon: 'warning', text: 'disk: low' },
      { icon: 'error', text: 'slurm: no partition' },
      { icon: 'circle-outline', text: 'env: not run' },
    ]);
  });

  it('gives the error when the check did not run, and a note when it reported nothing', () => {
    expect(targetCheckLines({ ...base, error: 'acadus-exp not found', checks: [] })).toEqual([
      { icon: 'error', text: 'acadus-exp not found' },
    ]);
    expect(targetCheckLines({ ...base, checks: [] })).toEqual([
      { icon: 'info', text: 'No checks were reported.' },
    ]);
  });
});

describe('the scope of the Zotero search (ACT-10)', () => {
  const personal = { id: '0', name: 'My Library', isGroup: false };
  const group = { id: '55', name: 'Lab Group', isGroup: true };
  const col = (key: string, name: string, parentKey: string | null) => ({
    key,
    name,
    parentKey,
    library: personal,
  });

  it('lists the personal library and the groups, saying which is which', () => {
    expect(libraryChoices([personal, group]).map((c) => [c.label, c.description])).toEqual([
      ['My Library', 'Personal library'],
      ['Lab Group', 'Group library'],
    ]);
  });

  it('puts All items first and the collections by their path, children under their parent', () => {
    const all = [col('c', 'Child', 'p'), col('p', 'Parent', null), col('z', 'Zeta', null)];
    expect(collectionChoices(all).map((c) => c.label)).toEqual([
      'All items',
      'Parent',
      'Parent / Child',
      'Zeta',
    ]);
    expect(collectionChoices(all)[0]?.value).toBeUndefined();
  });

  it('survives a parent that is missing and a cycle', () => {
    expect(collectionPath(col('c', 'Orphan', 'gone'), [col('c', 'Orphan', 'gone')])).toBe('Orphan');
    const a = col('a', 'A', 'b');
    const b = col('b', 'B', 'a');
    expect(collectionPath(a, [a, b])).toBe('B / A');
  });
});
