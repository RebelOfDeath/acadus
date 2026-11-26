import { describe, expect, it } from 'vitest';
import { failedCitationReport, type CitationReport } from '@acadus/core';
import { ARS_LICENSE_NOTICE, citationMessage } from '../../../src/references/citationMessage';

function report(partial: Partial<CitationReport>): CitationReport {
  return { checked: 0, unresolved: [], unresolvedDetails: [], warnings: [], raw: '', ...partial };
}

describe('citationMessage', () => {
  it('reports success as information', () => {
    expect(citationMessage(report({ checked: 12 }))).toEqual({
      level: 'info',
      text: 'All 12 citations resolved successfully.',
    });
  });

  it('lists unresolved keys with their reasons and the warnings, as information', () => {
    const message = citationMessage(
      report({
        checked: 5,
        unresolved: ['a', 'b'],
        unresolvedDetails: [
          { key: 'a', reason: 'not found' },
          { key: 'b', reason: 'wrong year' },
        ],
        warnings: ['slow'],
      }),
    );
    expect(message.level).toBe('info');
    expect(message.text).toContain('Checked 5 citations.');
    expect(message.text).toContain('Unresolved (2):');
    expect(message.text).toContain('  - a: not found');
    expect(message.text).toContain('  - b: wrong year');
    expect(message.text).toContain('  ! slow');
  });

  it('warns when the check did not complete or checked nothing', () => {
    expect(citationMessage(failedCitationReport('ARS is not configured'))).toMatchObject({
      level: 'warning',
    });
    expect(citationMessage(failedCitationReport('x')).text).toContain(
      'The citation check did not complete.',
    );
    const none = citationMessage(report({ checked: 0 }));
    expect(none.level).toBe('warning');
    expect(none.text).toContain('ARS finished without checking any citations');
  });

  it('keeps the licence notice of the plugin', () => {
    expect(ARS_LICENSE_NOTICE).toContain('CC-BY-NC-4.0');
  });
});
