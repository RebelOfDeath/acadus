import { describe, expect, it } from 'vitest';
import { locateProblems } from '../../../src/problems/manifestLocator';

/** Audit A, provenance area. Each `it.fails` documents a gap found when the provenance area was audited. */
const MANIFEST = [
  'version: 1',
  'producers:',
  '  - id: train',
  '    script: scripts/train.py',
  '    artifacts:',
  '      - id: acc',
  '        kind: value',
  '        path: out/m.json',
  '      - id: acc',
  '        kind: value',
  '        path: out/m.json',
  '',
].join('\n');

describe('PRV-09 problem placement in the Problems panel', () => {
  it.fails('PRV-09: a duplicate artifact id is placed on the entry it names, not on line 1', () => {
    const located = locateProblems(MANIFEST, [{ message: "Duplicate artifact id: 'acc'" }]);
    expect(located[0]?.line).toBeGreaterThan(0);
  });
  it.fails('PRV-09: a duplicate producer id is placed on the entry it names, not on line 1', () => {
    const text = MANIFEST + '  - id: train\n    script: scripts/other.py\n    artifacts: []\n';
    const located = locateProblems(text, [{ message: "Duplicate producer id: 'train'" }]);
    expect(located[0]?.line).toBeGreaterThan(0);
  });
});
