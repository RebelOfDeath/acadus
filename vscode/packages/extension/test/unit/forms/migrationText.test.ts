import { describe, expect, it } from 'vitest';
import { compileStatusLine, infraLine, migrationSummary } from '../../../src/forms/migrationText';

describe('the header of the template migration review (SUP-26)', () => {
  it('says the migrated manuscript compiles, or warns and names the first error', () => {
    expect(compileStatusLine({ compileSucceeded: true, compileErrorSummary: null })).toBe(
      '✓ Migrated manuscript compiles successfully.',
    );
    expect(
      compileStatusLine({
        compileSucceeded: false,
        compileErrorSummary: 'Undefined control sequence.',
      }),
    ).toBe(
      '⚠ Migrated manuscript did NOT compile cleanly. Review before applying. Undefined control sequence.',
    );
    expect(compileStatusLine({ compileSucceeded: false, compileErrorSummary: null })).toContain(
      'did NOT compile',
    );
  });

  it('lists the venue files that are applied without review, with the plugin marks', () => {
    expect(
      infraLine([
        { kind: 'added', path: 'acmart.cls' },
        { kind: 'removed', path: 'old.sty' },
        { kind: 'modified', path: 'references.bib' },
      ]),
    ).toBe(
      'Also applying automatically (venue class/style files): + acmart.cls, - old.sty, ~ references.bib',
    );
    expect(infraLine([])).toBe('No venue infrastructure files changed.');
  });

  it('puts the status, the venue files and the agent summary in one text, leaving out an empty summary', () => {
    const text = migrationSummary({
      compileSucceeded: true,
      compileErrorSummary: null,
      agentSummary: 'Moved the abstract.',
      infraChanges: [],
    });
    expect(text.split('\n\n')).toEqual([
      '✓ Migrated manuscript compiles successfully.',
      'No venue infrastructure files changed.',
      'Moved the abstract.',
    ]);
    expect(
      migrationSummary({
        compileSucceeded: true,
        compileErrorSummary: null,
        agentSummary: '  ',
        infraChanges: [],
      }).split('\n\n'),
    ).toHaveLength(2);
    expect(
      migrationSummary({
        compileSucceeded: false,
        compileErrorSummary: null,
        agentSummary: 'x',
        infraChanges: [],
      }),
    ).not.toMatch(/[\u2014\u2013]/);
  });
});
