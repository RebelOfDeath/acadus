import { describe, expect, it } from 'vitest';
import { ProvenanceGraphServiceKey } from '../../src/contracts';
import type { AcceptedRules, RuleCheckReport } from '../../src/ops/TextRulesOps';
import type { AcadusStatus } from '../../src/ops/ProvenanceOps';
import { opsProject } from './opsProject';
import { expectResultShape } from './resultShape';

const MANIFEST = `version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: []
    artifacts:
      - { id: ours, kind: value, path: results/m.json, selector: "$.ours" }
      - { id: base, kind: value, path: results/m.json, selector: "$.base" }
`;
const MAIN = `% acadus:holds ours > base
We beat the baseline.

% acadus:holds base > ours
The baseline is better.

% acadus:holds ours > other
We beat the other one.
`;

async function project() {
  const env = opsProject({
    '.acadus/manifest.yaml': MANIFEST,
    'scripts/train.py': '',
    'results/m.json': '{"ours": 2, "base": 1}',
    'paper/main.tex': MAIN,
  });
  await env.workspace.get(ProvenanceGraphServiceKey).rebuild();
  return env;
}

describe('the text rules tools', () => {
  it('checks the rules, and counts them in the status with the next steps', async () => {
    const env = await project();
    const report = (await env.call('acadus_check_rules')).json as RuleCheckReport;
    expectResultShape('acadus_check_rules', report);
    expect(report.rules.map((r) => [r.line, r.state])).toEqual([
      [1, 'needs_review'],
      [4, 'broken'],
      [7, 'cannot_check'],
    ]);
    const status = (await env.call('acadus_status')).json as AcadusStatus;
    expectResultShape('acadus_status', status);
    expect(status.textRules).toEqual({
      holds: 0,
      broken: 1,
      cannotCheck: 1,
      needsReview: 1,
      invalid: 0,
    });
    expect(status.nextSteps.join('\n')).toContain('1 claim(s) in the text contradict the values');
  });

  it('asks the person before it accepts a rule, and shows the sentence', async () => {
    const env = await project();
    env.platform.prompts.willConfirm(true);
    const outcome = await env.call('acadus_accept_rules', {
      rules: [{ file: 'paper/main.tex', line: 1 }],
    });
    const accepted = outcome.json as AcceptedRules;
    expectResultShape('acadus_accept_rules', accepted);
    expect(accepted.accepted.map((r) => r.state)).toEqual(['needs_review']);
    const asked = JSON.stringify(env.platform.prompts.callsOf('confirm')[0]?.args);
    expect(asked).toContain('ours > base');
    expect(asked).toContain('We beat the baseline.');
    const report = (await env.call('acadus_check_rules')).json as RuleCheckReport;
    expect(report.rules[0]?.state).toBe('holds');
  });

  it('accepts nothing when the person declines or the reference names no rule', async () => {
    const env = await project();
    env.platform.prompts.willConfirm(false);
    const declined = await env.call('acadus_accept_rules', {
      rules: [{ file: 'paper/main.tex', line: 1 }],
    });
    expect(declined.isError).toBe(true);
    const wrong = await env.call('acadus_accept_rules', {
      rules: [{ file: 'paper/main.tex', line: 2 }],
    });
    expect(wrong.text).toContain('No rule that can be accepted at paper/main.tex:2.');
    expect((await env.call('acadus_accept_rules', { rules: [] })).text).toContain(
      'Pass at least one rule.',
    );
    const report = (await env.call('acadus_check_rules')).json as RuleCheckReport;
    expect(report.rules[0]?.state).toBe('needs_review');
  });
});
