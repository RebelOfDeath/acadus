import { describe, expect, it } from 'vitest';
import { decideSyncAction } from '../../../src/pdf/PdfSyncPolicy';

describe('PDF sync mode (XC-16, ACT-92)', () => {
  it('does nothing in mode off, whatever changed', () => {
    expect(decideSyncAction('off', false, 'h1', undefined)).toBe('none');
  });

  it('does nothing while the PDF is current or there is no inputs digest', () => {
    expect(decideSyncAction('notify', true, 'h1', undefined)).toBe('none');
    expect(decideSyncAction('auto', true, 'h1', undefined)).toBe('none');
    expect(decideSyncAction('notify', false, undefined, undefined)).toBe('none');
  });

  it('compiles at once in mode auto', () => {
    expect(decideSyncAction('auto', false, 'h1', undefined)).toBe('compile');
    expect(decideSyncAction('auto', false, 'h1', 'h1')).toBe('compile');
  });

  it('notifies once per distinct inputs digest in mode notify', () => {
    expect(decideSyncAction('notify', false, 'h1', undefined)).toBe('notify');
    expect(decideSyncAction('notify', false, 'h1', 'h1')).toBe('none');
    expect(decideSyncAction('notify', false, 'h2', 'h1')).toBe('notify');
  });
});
