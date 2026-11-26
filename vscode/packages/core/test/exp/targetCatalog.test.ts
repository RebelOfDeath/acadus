import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AcadusExpKey,
  checkPassed,
  formatCheck,
  isLocalTarget,
  preselectTarget,
  registerExpServices,
  shouldAskForTarget,
  targetSummary,
  TargetCatalogKey,
} from '../../src/exp';
import { createExpHarness, type ExpHarness } from './support/harness';
import { THREE_TARGETS } from './support/FakeAcadusExp';

let h: ExpHarness;
beforeEach(async () => {
  h = await createExpHarness({ registrations: [registerExpServices] });
});
afterEach(async () => {
  await h.dispose();
});
const catalog = () => h.workspace.get(TargetCatalogKey);
const lastTargetsArgs = async () => {
  const call = (await h.fake.callsTo('targets')).at(-1)!;
  return call.slice(call.indexOf('targets'));
};

describe('target catalog (RUN-35, DSK-24)', () => {
  it('testTargetsAreListedWithTheirKindsDefaultAndProblems', async () => {
    await h.fake.targets(THREE_TARGETS);
    const list = await catalog().list();
    expect(list.error).toBeUndefined();
    expect(list.default).toBe('laptop');
    expect(list.targets.map((t) => t.name)).toEqual(['laptop', 'box', 'bad']);
    const [laptop, box, bad] = list.targets;
    expect(laptop!.isDefault).toBe(true);
    expect(isLocalTarget(laptop!)).toBe(true);
    expect(targetSummary(laptop!)).toBe('local, direct, venv');
    expect(isLocalTarget(box!)).toBe(false);
    expect(targetSummary(box!)).toBe('gpu-box, direct, docker');
    expect(bad!.valid).toBe(false);
    expect(bad!.problems).toEqual(["unknown host 'weird'"]);
    expect(preselectTarget(list, null, null)?.name).toBe('laptop');
  });

  it('testWithNoConfigurationTheImplicitLocalTargetIsOffered', async () => {
    const list = await catalog().list();
    expect(list.targets.map((t) => t.name)).toEqual(['local']);
    expect(list.targets[0]!.implicit).toBe(true);
    expect(isLocalTarget(list.targets[0]!)).toBe(true);
    expect(list.default).toBeNull();
    // One target: nothing to choose, so a picker does not open.
    expect(shouldAskForTarget('acadus-exp', list)).toBe(false);
  });

  it('testWhenAcadusExpIsMissingTheListSaysSo', async () => {
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      `${h.fake.dir}/gone`,
      'workspace',
    );
    const list = await catalog().list();
    expect(list.error).toBe('acadus-exp is not installed');
    expect(list.targets).toEqual([]);
    expect(shouldAskForTarget('acadus-exp', list)).toBe(false);
  });

  it('testBrokenOutputOfTargetsListIsAnErrorNotACrash', async () => {
    await h.fake.mode('malformed');
    expect((await catalog().list()).error).toBeDefined();
    await h.fake.mode('exit1-with-line');
    expect((await catalog().list()).error).toBe('the project has no manifest');
  });

  it('reads a target without a name as nothing, a missing valid flag as valid, and the default flag from the default name', async () => {
    await h.fake.targets({
      status: 'success',
      default: 'b',
      problems: ['plain problem', { message: 'object problem' }],
      targets: [{ valid: true }, { name: 'a' }, { name: 'b', summary: { host: 'h' } }, 'junk'],
    });
    const list = await catalog().list();
    expect(list.targets.map((t) => [t.name, t.valid, t.isDefault, t.host])).toEqual([
      ['a', true, false, ''],
      ['b', true, true, 'h'],
    ]);
    expect(list.problems).toEqual(['plain problem', 'object problem']);
  });

  it('testThePickerIsHiddenForTheBuiltInRunnerAndForASingleTarget', async () => {
    await h.fake.targets(THREE_TARGETS);
    const list = await catalog().list();
    expect(shouldAskForTarget('acadus-exp', list)).toBe(true);
    expect(shouldAskForTarget('built-in', list)).toBe(false);
    // The invalid target does not count: one valid target is nothing to choose between.
    const one = { ...list, targets: list.targets.filter((t) => t.name === 'laptop' || !t.valid) };
    expect(shouldAskForTarget('acadus-exp', one)).toBe(false);
  });

  it('testPreselectionPrefersTheLastChoiceThenTheManifestThenTheDefault', async () => {
    await h.fake.targets(THREE_TARGETS);
    const list = await catalog().list();
    expect(preselectTarget(list, null, null)?.name).toBe('laptop');
    expect(preselectTarget(list, null, 'box')?.name).toBe('box');
    expect(preselectTarget(list, 'laptop', 'box')?.name).toBe('laptop');
    expect(preselectTarget(list, 'box', 'laptop')?.name).toBe('box');
    // A remembered target that was deleted or is invalid falls through to the next rule.
    expect(preselectTarget(list, 'gone', 'box')?.name).toBe('box');
    expect(preselectTarget(list, 'bad', null)?.name).toBe('laptop');
  });
});

describe('target checks (RUN-35)', () => {
  it('testCheckTargetReturnsEachCheckWithItsStatus', async () => {
    await h.fake.checks({
      box: {
        checks: [
          { check: 'connection', status: 'failed', message: 'gpu-box: Connection refused' },
          {
            check: 'rsync',
            status: 'warning',
            message: 'rsync missing on the host; scp copies instead',
          },
          { check: 'workdir', status: 'ok', message: 'writable' },
        ],
        failed: 1,
        warnings: 1,
      },
    });
    const result = await catalog().check('box');
    expect(result.error).toBeUndefined();
    expect(checkPassed(result)).toBe(false);
    expect(result.failed).toBe(1);
    expect(result.warnings).toBe(1);
    expect(result.checks.map((c) => [c.check, c.status])).toEqual([
      ['connection', 'failed'],
      ['rsync', 'warning'],
      ['workdir', 'ok'],
    ]);
    expect(formatCheck(result)).toBe(
      '[failed] connection: gpu-box: Connection refused\n[warning] rsync: rsync missing on the host; scp copies instead\n[ok] workdir: writable',
    );
  });

  it('testCheckTargetThatPassesIsOk', async () => {
    const result = await catalog().check('local');
    expect(checkPassed(result)).toBe(true);
    expect(result.target).toBe('local');
    expect(result.checks.map((c) => c.check)).toEqual(['host']);
  });

  it('testCheckOfAnUnknownTargetIsAnErrorWithTheReason', async () => {
    const result = await catalog().check('nope');
    expect(checkPassed(result)).toBe(false);
    expect(result.error).toContain("no target named 'nope'");
    expect(formatCheck(result)).toBe(result.error);
  });

  it('testCheckWithAMissingToolSaysSo', async () => {
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      `${h.fake.dir}/gone`,
      'workspace',
    );
    expect((await catalog().check('box')).error).toBe('acadus-exp is not installed');
  });

  it('testCheckWithoutANameChecksTheDefault', async () => {
    await catalog().check(null);
    expect(await lastTargetsArgs()).toEqual(['targets', 'check']);
    await catalog().check('  ');
    expect(await lastTargetsArgs()).toEqual(['targets', 'check']);
  });

  it('testTheImplicitLocalTargetIsCheckedAsTheDefaultSinceAcadusExpDoesNotKnowItByName', async () => {
    // No target is configured: `local` is implicit, and `targets check local` would fail with unknown-target.
    await catalog().check('local');
    expect(await lastTargetsArgs()).toEqual(['targets', 'check']);
    // A configured target that is called local is checked by name.
    await h.fake.targets({
      ...THREE_TARGETS,
      targets: THREE_TARGETS.targets.map((t) =>
        t.name === 'laptop' ? { ...t, name: 'local' } : t,
      ),
      default: 'local',
    });
    await catalog().check('local');
    expect((await lastTargetsArgs()).at(-1)).toBe('local');
  });

  it('reports a result with no checks and a failure line as a command error, and shows "No checks" for an empty success', async () => {
    expect(formatCheck({ target: 't', checks: [], failed: 0, warnings: 0 })).toBe(
      'No checks were reported.',
    );
    await h.fake.mode('exit1-with-line');
    const result = await catalog().check('x');
    expect(result.error).toBe('the project has no manifest');
    expect(result.checks).toEqual([]);
  });

  it('uses one resolved executable', async () => {
    expect((await h.workspace.get(AcadusExpKey).resolve())?.path).toBe(h.fake.executable);
  });
});
