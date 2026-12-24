import { describe, expect, it } from 'vitest';
import { AgentEngineRegistryKey, ProvenanceGraphServiceKey } from '../../src/contracts';
import { registerAgentServices } from '../../src/agents';
import { registerConfigServices } from '../../src/config';
import type { AppliedRulesInfo, TextCheckInfo } from '../../src/ops/TextCheckOps';
import { TextCheckServiceKey, TextRuleServiceKey } from '../../src/rules';
import { FakeAgentEngine } from '../../src/testing';
import { opsProject } from '../ops/opsProject';
import { expectResultShape } from '../ops/resultShape';

const MANIFEST = `version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: []
    artifacts:
      - { id: ours, kind: value, path: results/m.json, selector: "$.ours" }
      - { id: base, kind: value, path: results/m.json, selector: "$.base" }
`;
const MAIN = `Our model scores \\acadusvalue{ours}. It beats the baseline (\\acadusvalue{base}).

The baseline (\\acadusvalue{base}) is the best.
`;
const finding = (sentence: string, rule: string, claim = 'a claim') => ({ sentence, rule, claim });

async function project(findings: unknown[] = [], main = MAIN) {
  const env = opsProject(
    {
      '.acadus/manifest.yaml': MANIFEST,
      'scripts/train.py': '',
      'results/m.json': '{"ours": 2, "base": 1}',
      'paper/main.tex': main,
      '.gitignore': 'build/\n',
    },
    { extra: [registerConfigServices, registerAgentServices] },
  );
  const fake = new FakeAgentEngine();
  env.workspace.get(AgentEngineRegistryKey).register(fake);
  env.platform.fs.setFile(
    `${env.platform.env.homeDir}/.acadus/acadus.conf`,
    'acadus.agents.roles.text-check.engine = "fake"\n',
  );
  fake.reply(JSON.stringify({ findings }));
  await env.workspace.get(ProvenanceGraphServiceKey).rebuild();
  const { fs } = env.workspace.platform;
  return {
    ...env,
    fake,
    checker: env.workspace.get(TextCheckServiceKey),
    read: (file: string) => fs.readText(env.abs(file)),
    write: (file: string, content: string) => fs.writeFileAtomic(env.abs(file), content),
  };
}

describe('TextCheckService', () => {
  it('reads all paragraphs in one call, and only what changed after that', async () => {
    const p = await project([finding('1.2', 'ours > base'), finding('2.1', 'base > ours')]);
    const first = await p.checker.check();
    expect(first).toMatchObject({ paragraphs: 2, read: 2, calls: 1, unusable: 0, failures: [] });
    expect(first.findings.map((f) => [f.line, f.rule, f.state, f.values])).toEqual([
      [1, 'ours > base', 'holds', 'ours is 2, base is 1'],
      [3, 'base > ours', 'broken', 'base is 1, ours is 2'],
    ]);
    const job = p.fake.lastJob;
    expect(job).toMatchObject({ role: 'text-check', kind: 'completion' });
    expect(job?.promptTemplate).toEqual({ id: 'text-check.system', version: 1 });

    const second = await p.checker.check();
    expect(second).toMatchObject({ read: 0, calls: 0 });
    expect(second.findings).toEqual(first.findings);

    p.fake.reply('{"findings": []}');
    await p.write('paper/main.tex', MAIN.replace('is the best', 'wins'));
    const third = await p.checker.check();
    expect(third).toMatchObject({ read: 1, calls: 1 });
    expect(p.fake.lastJob?.prompt).not.toContain('Our model');
    expect(third.findings.map((f) => f.rule)).toEqual(['ours > base']);
  });

  it('reads a paragraph again when a value it uses changed', async () => {
    const p = await project();
    await p.checker.check();
    await p.write('results/m.json', '{"ours": 3, "base": 1}');
    expect(await p.checker.check()).toMatchObject({ read: 1, calls: 1 });
  });

  it('keeps its cache out of git', async () => {
    const p = await project();
    await p.checker.check();
    expect(await p.read('.gitignore')).toContain('.acadus/text-check.json');
  });

  it('writes a rule above its sentence, accepted, without a new reading', async () => {
    const p = await project([finding('1.2', 'ours > base')]);
    const { findings } = await p.checker.check();
    const { applied, skipped } = await p.checker.apply(findings);
    expect([applied.length, skipped.length]).toEqual([1, 0]);
    expect(await p.read('paper/main.tex')).toBe(
      MAIN.replace(' It beats', '\n% acadus:holds ours > base\nIt beats'),
    );
    const { rules } = await p.workspace.get(TextRuleServiceKey).check();
    expect(rules.map((r) => r.state)).toEqual(['holds']);
    expect(await p.checker.check()).toMatchObject({ read: 0, findings: [] });
  });

  it('counts a rule as stated for every equal sentence of the file', async () => {
    const again =
      '\nAgain, ours is \\acadusvalue{ours}. It beats the baseline (\\acadusvalue{base}).\n';
    const p = await project([finding('3.2', 'ours > base')], MAIN + again);
    await p.checker.apply((await p.checker.check()).findings);
    expect((await p.checker.check()).findings).toEqual([]);
    expect((await p.read('paper/main.tex')).split('acadus:holds')).toHaveLength(2);
  });

  it('skips a rule whose sentence changed after it was read', async () => {
    const p = await project([finding('1.2', 'ours > base')]);
    const { findings } = await p.checker.check();
    await p.write('paper/main.tex', MAIN.replace('It beats', 'It ties with'));
    const { applied, skipped } = await p.checker.apply(findings);
    expect(applied).toEqual([]);
    expect(skipped[0]?.reason).toBe('The sentence changed since it was read.');
  });

  it('does not propose a finding again that a person turned down', async () => {
    const p = await project([finding('1.2', 'ours > base')]);
    await p.checker.dismiss((await p.checker.check()).findings);
    expect((await p.checker.check()).findings).toEqual([]);
    await p.write('results/m.json', '{"ours": 4, "base": 1}');
    expect(await p.checker.check()).toMatchObject({ read: 1, findings: [] });
  });

  it('says why a call failed, and reads its paragraphs the next time', async () => {
    const p = await project();
    p.fake.fail('no credit');
    const failed = await p.checker.check();
    expect(failed).toMatchObject({ read: 0, calls: 1, findings: [] });
    expect(failed.failures.join()).toContain('no credit');
    p.fake.reply('{"findings": []}');
    expect(await p.checker.check()).toMatchObject({ read: 2, failures: [] });
  });

  it('sends nothing when the AI backend is none, and still lists what was read', async () => {
    const p = await project([finding('1.2', 'ours > base')]);
    await p.checker.check();
    await p.platform.settings.update('acadus.ai.backend', 'none', 'user');
    expect((await p.checker.check()).findings).toHaveLength(1);
    await p.write('paper/main.tex', `${MAIN}\nNew \\acadusvalue{ours}.\n`);
    await expect(p.checker.check()).rejects.toThrow('no text is sent to a model');
  });

  it('checks one file, and names a file that is not there', async () => {
    const p = await project();
    await p.write('paper/other.tex', 'Other \\acadusvalue{ours}.\n');
    p.platform.events.emit('filesChanged', { paths: [p.abs('paper/other.tex')] });
    expect(await p.checker.check({ file: 'paper/other.tex' })).toMatchObject({ paragraphs: 1 });
    await expect(p.checker.check({ file: 'nope.tex' })).rejects.toThrow('nope.tex');
  });
});

describe('the Check text tools', () => {
  it('list findings, ask the person, write the rules and drop what was turned down', async () => {
    const p = await project([finding('1.2', 'ours > base'), finding('2.1', '', 'false claim')]);
    const report = (await p.call('acadus_check_text')).json as TextCheckInfo;
    expectResultShape('acadus_check_text', report);
    const [rule, bare] = report.findings;
    expect(bare?.state).toBe('unverified');
    expect((await p.call('acadus_apply_rules', { ids: [bare?.id] })).isError).toBe(true);
    expect((await p.call('acadus_apply_rules', { ids: ['t0'] })).isError).toBe(true);
    p.platform.prompts.willConfirm(true);
    const outcome = await p.call('acadus_apply_rules', { ids: [rule?.id], dismissIds: [bare?.id] });
    const applied = outcome.json as AppliedRulesInfo;
    expectResultShape('acadus_apply_rules', applied);
    expect([applied.applied.length, applied.skipped, applied.dismissed]).toEqual([1, [], 1]);
    expect(JSON.stringify(p.platform.prompts.callsOf('confirm')[0]?.args)).toContain('It beats');
    expect(((await p.call('acadus_check_text')).json as TextCheckInfo).findings).toEqual([]);
  });

  it('write nothing when the person declines', async () => {
    const p = await project([finding('1.2', 'ours > base')]);
    const report = (await p.call('acadus_check_text')).json as TextCheckInfo;
    p.platform.prompts.willConfirm(false);
    const outcome = await p.call('acadus_apply_rules', { ids: [report.findings[0]?.id] });
    expect(outcome.isError).toBe(true);
    expect(await p.read('paper/main.tex')).toBe(MAIN);
  });
});
