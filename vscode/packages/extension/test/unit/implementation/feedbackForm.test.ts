import { describe, expect, it } from 'vitest';
import type { ProposalDraft } from '@acadus/core';
import { feedbackData, keptDrafts } from '../../../src/implementation/feedbackForm';

const drafts: ProposalDraft[] = [
  {
    kind: 'ideation-edit',
    ideaId: 'idea-a-abcdef',
    type: '',
    label: '',
    statement: 'New statement',
    rationale: 'Because.',
  },
  {
    kind: 'ideation-suggest',
    ideaId: 'idea-a-abcdef',
    type: 'question',
    label: 'Why?',
    statement: 'Why is it hard?',
    rationale: 'It was.',
  },
];

describe('the feedback form of the forms area (IMP-17, ACT-97)', () => {
  it('shows an edit as an edit and a suggestion as a suggestion', () => {
    expect(feedbackData(drafts).drafts.map((d) => d.kind)).toEqual(['edit', 'suggest']);
    expect(feedbackData(drafts).drafts[1]).toMatchObject({ type: 'question', label: 'Why?' });
  });

  it('keeps the drafts the form returns, with the text as edited', () => {
    const kept = keptDrafts(drafts, {
      drafts: [{ index: 1, label: 'Edited?', statement: 'Edited statement', rationale: 'New why' }],
    });
    expect(kept).toEqual([
      { ...drafts[1], label: 'Edited?', statement: 'Edited statement', rationale: 'New why' },
    ]);
  });

  it('files nothing for a closed form, and nothing for a form with no draft kept', () => {
    expect(keptDrafts(drafts, undefined)).toBeUndefined();
    expect(keptDrafts(drafts, { drafts: [] })).toEqual([]);
  });

  it('ignores an index that names no draft', () => {
    expect(
      keptDrafts(drafts, { drafts: [{ index: 7, label: '', statement: 'x', rationale: '' }] }),
    ).toEqual([]);
  });
});
