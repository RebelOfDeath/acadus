import { describe, expect, it } from 'vitest';
import {
  comparisonHasNoValues,
  countActive,
  countEnded,
  countProblems,
  emptyCounts,
  ExperimentFormat,
  ideaText,
  isDriverLost,
  isInProgress,
  parseCounts,
  parseExperimentComparison,
  parseExperimentEntry,
  parseExperimentPlan,
  parseExperimentRun,
  parseExperimentStatus,
  planSummary,
  problemTexts,
  schedulerText,
} from '../../src/exp';
import type { JsonObject } from '../../src/model/json';
import * as fixtures from './support/ExperimentFixtures';

const obj = (value: unknown) => JSON.parse(JSON.stringify(value)) as JsonObject;
const status = (scenario: Record<string, unknown>) =>
  parseExperimentStatus(obj((scenario['statuses'] as unknown[])[0]));

describe('ExperimentFormat.number (IDX-07, decision L9)', () => {
  it('testNumbersPrintToFourSignificantDigits', () => {
    expect(ExperimentFormat.number(0.615)).toBe('0.615');
    expect(ExperimentFormat.number(0.0070710678)).toBe('0.007071');
    expect(ExperimentFormat.number(12.0)).toBe('12');
    expect(ExperimentFormat.number(0.0)).toBe('0');
    expect(ExperimentFormat.number(null)).toBe('');
    expect(ExperimentFormat.number(Number.NaN)).toBe('');
    expect(ExperimentFormat.number(1234567.0)).toBe('1235000');
    expect(ExperimentFormat.number(0.0000001234567)).toBe('1.235E-7');
  });

  it('prints Java-style exponents (IDX-07 acceptance: 0.00000012 is 1.2E-7)', () => {
    expect(ExperimentFormat.number(0.00000012)).toBe('1.2E-7');
    expect(ExperimentFormat.number(1.2e-7)).toBe('1.2E-7');
    expect(ExperimentFormat.number(-0.00000012)).toBe('-1.2E-7');
    expect(ExperimentFormat.number(1e-20)).toBe('1E-20');
  });

  it('keeps BigDecimal.toString plain at a decimal exponent of -6 and switches below it', () => {
    // 1.2E-6: precision - scale = -5, which is outside the plain band, but BigDecimal.toString writes it plain.
    expect(ExperimentFormat.number(0.0000012)).toBe('0.0000012');
    expect(ExperimentFormat.number(0.00000012)).toBe('1.2E-7');
    // Inside the band: 0.0001234 has precision - scale = -3.
    expect(ExperimentFormat.number(0.0001234)).toBe('0.0001234');
    expect(ExperimentFormat.number(0.00001234)).toBe('0.00001234');
    expect(ExperimentFormat.number(0.000001234)).toBe('0.000001234');
  });

  it('switches to scientific notation above nine integer digits', () => {
    expect(ExperimentFormat.number(123456789)).toBe('123500000');
    expect(ExperimentFormat.number(999999999)).toBe('1E+9');
    expect(ExperimentFormat.number(1234567890)).toBe('1.235E+9');
    expect(ExperimentFormat.number(1e10)).toBe('1E+10');
    expect(ExperimentFormat.number(-1e10)).toBe('-1E+10');
    expect(ExperimentFormat.number(1.5e12)).toBe('1.5E+12');
  });

  it('rounds half up on the exact binary value, not on the shortest decimal', () => {
    // Values computed with exact decimal arithmetic (Python decimal, ROUND_HALF_UP, 4 digits), which is BigDecimal(MathContext(4)).
    expect(ExperimentFormat.number(1.0005)).toBe('1');
    expect(ExperimentFormat.number(0.12345)).toBe('0.1235');
    expect(ExperimentFormat.number(1.2345)).toBe('1.234');
    expect(ExperimentFormat.number(0.5)).toBe('0.5');
    expect(ExperimentFormat.number(0.125)).toBe('0.125');
    expect(ExperimentFormat.number(0.1 + 0.2)).toBe('0.3');
    // 1.0625 is exact in binary: a tie rounds away from zero.
    expect(ExperimentFormat.number(1.0625)).toBe('1.063');
    expect(ExperimentFormat.number(-1.0625)).toBe('-1.063');
  });

  it('rolls 9999.5 over into 10000 and strips the zeros', () => {
    expect(ExperimentFormat.number(9999.5)).toBe('10000');
    expect(ExperimentFormat.number(0.99995)).toBe('1');
    expect(ExperimentFormat.number(99999.5)).toBe('100000');
  });

  it('handles negative numbers, infinities and subnormals', () => {
    expect(ExperimentFormat.number(-0.615)).toBe('-0.615');
    expect(ExperimentFormat.number(-0)).toBe('0');
    expect(ExperimentFormat.number(Number.POSITIVE_INFINITY)).toBe('');
    expect(ExperimentFormat.number(Number.NEGATIVE_INFINITY)).toBe('');
    expect(ExperimentFormat.number(5e-324)).toBe('4.941E-324');
    expect(ExperimentFormat.number(Number.MAX_VALUE)).toBe('1.798E+308');
  });
});

describe('experiment models (IDX-07)', () => {
  it('reads counts leniently and derives problems, active and ended', () => {
    const counts = parseCounts(
      obj({
        planned: 8,
        finished: 3,
        failed: 1,
        cancelled: 2,
        lost: 1,
        running: 1,
        queued: 1,
        extra: 5,
      }),
    );
    expect(countProblems(counts)).toBe(4);
    expect(countActive(counts)).toBe(2);
    expect(countEnded(counts)).toBe(7);
    expect(parseCounts(null)).toEqual(emptyCounts());
    expect(parseCounts(obj({ planned: 'x', finished: null }))).toEqual(emptyCounts());
  });

  it('testTheListShowsIdProducerIdeaStateProgressAndProblems', () => {
    const entry = parseExperimentEntry(
      obj({
        id: 'sweep',
        valid: true,
        problems: [],
        producer: 'train',
        tests: fixtures.TESTS,
        state: 'running',
        planned: 4,
        counts: {
          planned: 4,
          pending: 1,
          queued: 0,
          running: 1,
          finished: 1,
          failed: 1,
          cancelled: 0,
          lost: 0,
        },
      }),
    )!;
    expect(entry.producer).toBe('train');
    expect(ideaText(entry)).toBe(`${fixtures.IDEA}@2`);
    expect(ExperimentFormat.progress(entry.counts)).toBe('2/4');
    expect(ExperimentFormat.problemText(entry.counts)).toBe('1 failed');

    const broken = parseExperimentEntry(
      obj({
        id: 'broken',
        valid: false,
        problems: [{ severity: 'error', message: "unknown field 'seeds2'" }],
      }),
    )!;
    expect(broken.valid).toBe(false);
    expect(broken.problems).toEqual(["unknown field 'seeds2'"]);
    expect(broken.state).toBeNull();
    expect(broken.counts).toBeNull();
    expect(ExperimentFormat.progress(broken.counts)).toBe('');
  });

  it('skips entries without an id and accepts plain-string problems', () => {
    expect(parseExperimentEntry(obj({ producer: 'train' }))).toBeNull();
    expect(problemTexts(['a', { message: 'b' }, 3, null, { other: 1 }, true])).toEqual([
      'a',
      'b',
      '3',
      'true',
    ]);
    expect(parseExperimentEntry(obj({ id: 'x' }))!.valid).toBe(true);
  });

  it('keeps every run and its Slurm fields', () => {
    const s = status(fixtures.slurm());
    expect(s.runs).toHaveLength(2);
    const queued = s.runs.find((r) => r.state === 'queued')!;
    expect(queued.jobId).toBe('4711_1');
    expect(schedulerText(queued)).toBe('PENDING (Priority)');
    expect(schedulerText(s.runs.find((r) => r.state === 'running')!)).toBe('RUNNING');
    expect(s.driverPid).toBe(4242);
    expect(s.budgetMaxRuns).toBe(10);
    expect(s.budgetMaxHours).toBe(2.5);
    expect(isInProgress(s)).toBe(true);
    expect(parseExperimentRun(obj({})).state).toBe('pending');
    expect(schedulerText({ schedulerState: 'DONE', schedulerDetail: '  ' })).toBe('DONE');
    expect(schedulerText({ schedulerState: null, schedulerDetail: 'x' })).toBeNull();
  });

  it('a state that is running or a live driver is in progress; a dead driver is not followed', () => {
    expect(isInProgress({ state: 'running', driverAlive: false })).toBe(true);
    expect(isInProgress({ state: 'incomplete', driverAlive: true })).toBe(true);
    expect(isInProgress({ state: 'incomplete', driverAlive: false })).toBe(false);
    expect(isDriverLost({ stopped: 'driver-lost' })).toBe(true);
    expect(isDriverLost({ stopped: 'cancelled' })).toBe(false);
  });

  it('testTheSummaryLineSaysStateProgressDriverAndWhyItStopped', () => {
    expect(ExperimentFormat.summaryLine(status(fixtures.slurm()), null)).toBe(
      'running: 0/2 runs ended, 2 in progress, driver alive (pid 4242), target local',
    );
    expect(ExperimentFormat.summaryLine(status(fixtures.incompleteWithFailures()), null)).toBe(
      'incomplete: 4/4 runs ended, 1 failed, 1 cancelled, stopped: cancelled, target local',
    );
    expect(ExperimentFormat.summaryLine(null, 'acadus-exp is not installed')).toBe(
      'acadus-exp is not installed',
    );
    expect(ExperimentFormat.summaryLine(null, null)).toBe('');
    expect(ExperimentFormat.summaryLine(status(fixtures.driverLost()), null)).toBe(
      'incomplete: 1/4 runs ended, 1 in progress, the driver died; its runs may still be going, target local',
    );
  });

  it('compares: mean and spread, no spread for one run, and no values when nothing finished', () => {
    const c = parseExperimentComparison(obj(fixtures.compare));
    expect(c.metrics).toEqual(['acc']);
    const first = c.configurations[0]!.metrics['acc']!;
    expect(first.n).toBe(2);
    expect(ExperimentFormat.meanStd(first)).toBe('0.615 ± 0.007071');
    const second = c.configurations[1]!.metrics['acc']!;
    expect(second.std).toBeNull();
    expect(ExperimentFormat.meanStd(second)).toBe('0.715');
    expect(c.configurations[1]!.runs.failed).toBe(1);
    expect(comparisonHasNoValues(c)).toBe(false);

    const empty = parseExperimentComparison(obj(fixtures.compareNothingFinished));
    expect(comparisonHasNoValues(empty)).toBe(true);
    expect(ExperimentFormat.meanStd(empty.configurations[0]!.metrics['acc'])).toBe('');
    expect(ExperimentFormat.meanStd(undefined)).toBe('');
    expect(ExperimentFormat.problemText(empty.configurations[0]!.runs)).toBe('2 failed');
  });

  it('takes the configuration index from its position when the file has none', () => {
    const c = parseExperimentComparison(
      obj({ configurations: [{ id: 'a' }, 'junk', { id: 'b' }] }),
    );
    expect(c.configurations.map((x) => [x.index, x.id])).toEqual([
      [0, 'a'],
      [2, 'b'],
    ]);
  });

  it('reads a plan from its keys or counts the runs by action', () => {
    const byKeys = parseExperimentPlan(
      obj({ configurations: [{}, {}], runs: [{}, {}, {}, {}], to_run: 2, skipped: 1, deferred: 1 }),
    );
    expect(planSummary(byKeys)).toBe(
      '4 runs in 2 configurations: 2 to start, 1 already finished at this commit, 1 beyond the budget of one start.',
    );
    const byAction = parseExperimentPlan(
      obj({
        configurations: [{}],
        runs: [
          { action: 'run' },
          { action: 'run' },
          { action: 'skipped' },
          { action: 'deferred' },
          { action: 'deferred' },
        ],
      }),
    );
    expect([byAction.toRun, byAction.skipped, byAction.deferred]).toEqual([2, 1, 2]);
    const eight = parseExperimentPlan(
      obj({
        configurations: [{}, {}, {}, {}],
        runs: Array.from({ length: 8 }, () => ({})),
        to_run: 6,
        skipped: 2,
        deferred: 0,
      }),
    );
    expect(planSummary(eight)).toBe(
      '8 runs in 4 configurations: 6 to start, 2 already finished at this commit, 0 beyond the budget of one start.',
    );
  });

  it('prints parameters in the order the object has them', () => {
    expect(
      ExperimentFormat.params(
        obj({ depth: 2, lr: 0.1, name: 'x', nothing: null, nested: { a: 1 } }),
      ),
    ).toBe('depth=2, lr=0.1, name=x, nothing=null, nested={"a":1}');
    expect(ExperimentFormat.params(null)).toBe('');
  });
});
