import { describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@acadus/core/testing';
import { planIdOf } from '../../../src/implementation/handlers';
import { planIdOfPath } from '../../../src/implementation/lensModel';

const { workspace } = createTestWorkspace({ root: '/project' });
const uri = (fsPath: string) => ({ scheme: 'file', fsPath });

describe('the plan a palette command acts on (IMP-07)', () => {
  it('is the plan file open in the editor when the command carries nothing', () => {
    expect(planIdOf(workspace, undefined, '/project/.acadus/plans/plan-beta-bbbbbb.md')).toBe(
      'plan-beta-bbbbbb',
    );
  });

  it('is nothing when the open file is not a plan, or is outside the project', () => {
    expect(planIdOf(workspace, undefined, '/project/paper/main.tex')).toBeUndefined();
    expect(
      planIdOf(workspace, undefined, '/project/.acadus/plans/old/plan-a-abc123.md'),
    ).toBeUndefined();
    expect(
      planIdOf(workspace, undefined, '/elsewhere/.acadus/plans/plan-a-abc123.md'),
    ).toBeUndefined();
    expect(planIdOf(workspace, undefined, undefined)).toBeUndefined();
  });

  it('prefers what the caller named: an id, then a file, over the editor', () => {
    const open = '/project/.acadus/plans/plan-open-aaaaaa.md';
    expect(planIdOf(workspace, { planId: 'plan-named-bbbbbb' }, open)).toBe('plan-named-bbbbbb');
    expect(planIdOf(workspace, uri('/project/.acadus/plans/plan-file-cccccc.md'), open)).toBe(
      'plan-file-cccccc',
    );
  });

  it('reads the id of a plan path', () => {
    expect(planIdOfPath('.acadus/plans/plan-a-abc123.md')).toBe('plan-a-abc123');
    expect(planIdOfPath('.acadus/plans/plan-a-abc123.json')).toBeUndefined();
  });
});
