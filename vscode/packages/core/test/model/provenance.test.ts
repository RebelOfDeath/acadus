import { describe, expect, it } from 'vitest';
import {
  executionSucceeded,
  failedCitationReport,
  ideaRefShort,
  isValidImplementationId,
  isValidPlanId,
  producerRunKind,
  producerRunSummary,
  producerRunsOnBuiltIn,
  STALE_REASONS,
} from '../../src/model';

describe('Producer helpers', () => {
  it('runKind is python without a run block or without a kind', () => {
    expect(producerRunKind({ run: undefined })).toBe('python');
    expect(producerRunKind({ run: null })).toBe('python');
    expect(producerRunKind({ run: {} })).toBe('python');
    expect(producerRunKind({ run: { kind: null } })).toBe('python');
  });

  it('runKind reads the kind, also a number the way contentOrNull does', () => {
    expect(producerRunKind({ run: { kind: 'command' } })).toBe('command');
    expect(producerRunKind({ run: { kind: 5 } })).toBe('5');
  });

  it('runsOnBuiltIn needs a python kind and a script', () => {
    expect(producerRunsOnBuiltIn({ run: null, script: 'a.py' })).toBe(true);
    expect(producerRunsOnBuiltIn({ run: { kind: 'python', script: 'a.py' }, script: 'a.py' })).toBe(
      true,
    );
    expect(producerRunsOnBuiltIn({ run: null, script: '' })).toBe(false);
    expect(producerRunsOnBuiltIn({ run: { kind: 'command' }, script: '' })).toBe(false);
  });

  it('runSummary shows the script first', () => {
    expect(producerRunSummary({ run: { kind: 'command', argv: ['x'] }, script: 'a.py' })).toBe(
      'a.py',
    );
  });

  it('runSummary shows a command as its argv joined by spaces', () => {
    expect(
      producerRunSummary({
        run: { kind: 'command', argv: ['acadus-exp', 'experiment', 'aggregate', 'lr'] },
        script: '',
      }),
    ).toBe('acadus-exp experiment aggregate lr');
  });

  it('runSummary uses non-primitive argv parts as empty text and keeps numbers', () => {
    expect(
      producerRunSummary({
        run: { kind: 'command', argv: ['a', null, 2, { x: 1 }, true] },
        script: '',
      }),
    ).toBe('a  2  true');
  });

  it('runSummary falls back to shell, then to the word command', () => {
    expect(
      producerRunSummary({ run: { kind: 'command', shell: 'make results' }, script: '' }),
    ).toBe('make results');
    expect(producerRunSummary({ run: { kind: 'command' }, script: '' })).toBe('command');
  });

  it('runSummary cuts a long command at 60 characters', () => {
    const long = 'x'.repeat(100);
    expect(producerRunSummary({ run: { kind: 'command', shell: long }, script: '' })).toBe(
      'x'.repeat(60),
    );
  });

  it('runSummary names another kind', () => {
    expect(producerRunSummary({ run: { kind: 'notebook' }, script: '' })).toBe('notebook');
  });
});

describe('other model helpers', () => {
  it('lists the stale reasons of the Kotlin enum', () => {
    expect(STALE_REASONS).toHaveLength(7);
    expect(STALE_REASONS[0]).toBe('NONE');
    expect(STALE_REASONS).toContain('FINGERPRINT_VERSION');
  });

  it('executionSucceeded mirrors ExecutionResult.succeeded', () => {
    const base = { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
    expect(executionSucceeded(base)).toBe(true);
    expect(executionSucceeded({ ...base, exitCode: 1 })).toBe(false);
    expect(executionSucceeded({ ...base, timedOut: true })).toBe(false);
    expect(executionSucceeded({ ...base, cancelled: true })).toBe(false);
  });

  it('failedCitationReport sets the failure and the raw text', () => {
    expect(failedCitationReport('boom')).toEqual({
      checked: 0,
      unresolved: [],
      unresolvedDetails: [],
      warnings: [],
      raw: 'boom',
      failure: 'boom',
    });
  });

  it('id helpers follow the Kotlin regexes', () => {
    expect(isValidImplementationId('impl-probe-k3x9q2')).toBe(true);
    expect(isValidImplementationId('impl-probe-K3X9Q2')).toBe(false);
    expect(isValidImplementationId('plan-probe-k3x9q2')).toBe(false);
    expect(isValidPlanId('plan-probe-m4n8r1')).toBe(true);
    expect(isValidPlanId('plan-probe-m4n8')).toBe(false);
    expect(ideaRefShort({ idea: 'idea-x-abcdef', version: 3 })).toBe('idea-x-abcdef@3');
  });
});
