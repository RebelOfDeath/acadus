import { describe, expect, it } from 'vitest';
import type { FreshnessReport } from '@acadus/core';
import { freshnessDocumentName, freshnessMarkdown } from '../../../src/staleness/freshnessMarkdown';

const report: FreshnessReport = {
  producerId: 'train',
  title: "Acadus: Freshness for 'train'",
  artifacts: [
    { artifactId: 'acc', text: 'fresh' },
    { artifactId: 'f1', text: 'Input changed' },
  ],
  inputsLine:
    'Inputs hash CHANGED (fingerprint version 2)\n  Recorded: sha256:aaaa…\n  Current:  sha256:bbbb…',
  summary: '',
  inputs: [
    { path: 'data/iris.csv', hashPrefix: 'sha256:1234…' },
    { path: 'scripts/a|b.py', hashPrefix: 'missing' },
  ],
  fingerprintVersion: 2,
  recordedInputsHash: 'x',
  currentInputsHash: 'y',
  inputsHashMatches: false,
  recordedByAnotherEnvironment: false,
  environmentNote: undefined,
  offerRegenerate: false,
};

describe('freshnessMarkdown', () => {
  it('lays out the title, the artifacts, the hash state and the input table', () => {
    const text = freshnessMarkdown(report);
    expect(text.startsWith("# Acadus: Freshness for 'train'\n")).toBe(true);
    expect(text).toContain('- `acc`: fresh');
    expect(text).toContain('- `f1`: Input changed');
    expect(text).toContain(
      '```text\nInputs hash CHANGED (fingerprint version 2)\n  Recorded: sha256:aaaa…',
    );
    expect(text).toContain('| Input path | Current hash (prefix) |');
    expect(text).toContain('| data/iris.csv | sha256:1234… |');
    expect(text).toContain('| scripts/a\\|b.py | missing |');
    expect(text).not.toContain('Regenerate');
    expect(text.endsWith('\n')).toBe(true);
  });

  it('adds the environment note and the regenerate hint when core asks for it', () => {
    const text = freshnessMarkdown({
      ...report,
      recordedByAnotherEnvironment: true,
      environmentNote: 'This fingerprint is version 1.',
      offerRegenerate: true,
    });
    expect(text).toContain('This fingerprint is version 1.');
    expect(text).toContain('Acadus: Regenerate All Stale Artifacts');
  });

  it('leaves out the input table when there are no inputs', () => {
    expect(freshnessMarkdown({ ...report, inputs: [] })).not.toContain('## Inputs\n');
  });

  it('names the document after the producer with only safe characters', () => {
    expect(freshnessDocumentName('train')).toBe('freshness-train.md');
    expect(freshnessDocumentName('a b/c:d')).toBe('freshness-a_b_c_d.md');
  });
});
