import { describe, expect, it } from 'vitest';
import { shouldNotifyFailure } from '../../../src/latex/compileToast';

describe('the compile failure toast', () => {
  it('is left out when a PDF viewer is visible, since its error card says the same', () => {
    expect(shouldNotifyFailure(false, true)).toBe(false);
  });

  it('is shown for a failure when no viewer is visible', () => {
    expect(shouldNotifyFailure(false, false)).toBe(true);
  });

  it('is always shown for a compile that succeeded, with a viewer or without', () => {
    expect(shouldNotifyFailure(true, true)).toBe(true);
    expect(shouldNotifyFailure(true, false)).toBe(true);
  });
});
