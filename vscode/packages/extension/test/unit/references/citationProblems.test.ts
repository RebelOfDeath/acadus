import { describe, expect, it } from 'vitest';
import { type CiteCheckReport, parseCiteReport } from '@acadus/core';
import {
  citationLabel,
  citationMessage,
  locateCitationProblems,
} from '../../../src/references/citationProblems';

const BIB = [
  '@article{smith2020study,',
  '  title={A study}',
  '}',
  '',
  '@article{lee2019wrong,',
  '  title={Wrong}',
  '}',
  '',
  '@inproceedings{ghost2021,',
  '  title={Ghost}',
  '}',
  '',
].join('\n');

function report(problems: boolean): CiteCheckReport {
  const entries: unknown[] = [
    {
      key: 'smith2020study',
      status: 'verified',
      reason: 'found by its DOI in Crossref',
      differences: [],
      kb: null,
    },
  ];
  if (problems) {
    entries.push(
      {
        key: 'ghost2021',
        status: 'not_found',
        reason: 'No record matches the title.',
        differences: [],
        closest: { title: 'A ghostly paper', year: 2020 },
        kb: null,
      },
      {
        key: 'lee2019wrong',
        status: 'mismatch',
        reason: 'found by its DOI in Crossref, but the year differ',
        differences: [{ field: 'year', bib: '2018', found: 2019 }],
        kb: null,
      },
    );
  }
  const parsed = parseCiteReport({
    status: problems ? 'issues' : 'success',
    file: 'refs.bib',
    offline: false,
    knowledge_base: null,
    summary: {
      total: entries.length,
      verified: 1,
      mismatch: problems ? 1 : 0,
      not_found: problems ? 1 : 0,
      skipped: 0,
      in_kb: null,
      lookup_errors: 0,
    },
    entries,
  });
  if (parsed === undefined) throw new Error('not a report');
  return parsed;
}

describe('citation problems', () => {
  it('locates each problem on the line of its entry, in file order', () => {
    const located = locateCitationProblems(report(true), BIB);
    expect(located.map((p) => [p.entry.key, p.line])).toEqual([
      ['lee2019wrong', 4],
      ['ghost2021', 8],
    ]);
    expect(located[0]?.message).toBe(
      'lee2019wrong: year is 2018 in the bibliography, 2019 in the record',
    );
    expect(located[1]?.message).toBe(
      'ghost2021: No record matches the title. Closest match: A ghostly paper (2020).',
    );
    expect(citationLabel(located[0]!)).toBe('Differs: lee2019wrong');
    expect(citationLabel(located[1]!)).toBe('Not found: ghost2021');
  });

  it('puts an entry that is not in the text on the first line', () => {
    const located = locateCitationProblems(report(true), '');
    expect(located.map((p) => p.line)).toEqual([0, 0]);
  });

  it('has no problems for a clean report, and says so as information', () => {
    expect(locateCitationProblems(report(false), BIB)).toEqual([]);
    expect(citationMessage(report(false), 'refs.bib')).toEqual({
      level: 'info',
      text: 'All 1 entries checked: 1 verified, no problems. (refs.bib)',
    });
  });

  it('warns when an entry has a problem', () => {
    const message = citationMessage(report(true), 'refs.bib');
    expect(message.level).toBe('warning');
    expect(message.text).toContain('1 with differences, 1 not found');
  });
});
