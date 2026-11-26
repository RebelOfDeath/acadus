import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NO_OPERATION } from '../../src/contracts';
import { AcadusExpRunner, ExpResult, parseTargetList, shouldAskForTarget } from '../../src/exp';
import type { JsonObject } from '../../src/model/json';
import type { Producer } from '../../src/model/provenance';
import type { JsonObject } from '../../src/model/json';
import { createExpHarness, type ExpHarness } from './support/harness';
import { expRegistrations } from './support/setup';

// Audit A, area running. `targets list` of acadus-exp 0.2.0 on a project with no compute configuration (output
// captured from the installed tool; docs/cli.md of acadus-exp: the list ends with the implicit `local` target,
// marked "implicit": true). The Kotlin plugin assumed the list is empty in that case.
const TARGETS_LIST_0_2_0: JsonObject = {
  status: 'success',
  default: null,
  layers: [],
  targets: [
    {
      name: 'local',
      valid: true,
      default: false,
      implicit: true,
      layers: {},
      problems: [],
      summary: { host: 'local', scheduler: 'direct', env: 'bare' },
    },
  ],
  problems: [],
  errors: 0,
  warnings: 0,
};

const producer: Producer = {
  id: 'train',
  script: 'scripts/train.py',
  interpreter: 'project',
  inputs: [],
  artifacts: [],
  args: [],
  env: {},
  tests: [],
};

let h: ExpHarness;
beforeEach(async () => {
  h = await createExpHarness({ registrations: expRegistrations() });
});
afterEach(async () => {
  await h.dispose();
});

describe('audit A: running', () => {
  it('RUN-24: a run on the implicit local target that acadus-exp 0.2.0 lists still gets --timeout', async () => {
    await h.fake.targets(TARGETS_LIST_0_2_0);
    await new AcadusExpRunner(h.workspace).run({ producer }, NO_OPERATION);
    expect((await h.fake.callsTo('run'))[0]).toContain('--timeout');
  });

  // `targets list` of acadus-exp 0.2.0 with one configured target (.acadus/compute.yaml with `laptop`, default laptop).
  const ONE_CONFIGURED_TARGET_0_2_0: JsonObject = {
    status: 'success',
    default: 'laptop',
    targets: [
      {
        name: 'laptop',
        valid: true,
        default: true,
        problems: [],
        summary: { host: 'local', scheduler: 'direct', env: 'bare' },
      },
      {
        name: 'local',
        valid: true,
        default: false,
        implicit: true,
        problems: [],
        summary: { host: 'local', scheduler: 'direct', env: 'bare' },
      },
    ],
    problems: [],
  };

  it('RUN-36: one configured target plus the implicit local one that acadus-exp 0.2.0 lists is not a choice to ask about', () => {
    const json = ONE_CONFIGURED_TARGET_0_2_0;
    const list = parseTargetList(new ExpResult(0, json, JSON.stringify(json), ''));
    expect(shouldAskForTarget('acadus-exp', list)).toBe(false);
  });
});
