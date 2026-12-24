import { describe, expect, it } from 'vitest';
import { registerAgentServices } from '../../src/agents';
import { registerConfigServices } from '../../src/config';
import { AgentEngineRegistryKey, ProvenanceGraphServiceKey } from '../../src/contracts';
import type { RewriteDecision, SuggestedWordingInfo } from '../../src/ops/RegenerationOps';
import { tryApplyRewrite } from '../../src/propagation';
import { TextRuleServiceKey, WordingServiceKey } from '../../src/rules';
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
const MAIN = `% acadus:holds ours > base
Our model wins. It is new.

% acadus:holds ours > base
We beat the baseline.

% acadus:holds base > ours
This one is true.
`;
const rewrites = [
  { sentence: 1, text: 'We lose to the baseline.', rules: ['ours < base'] },
  { sentence: 2, text: 'Our model comes second.', rules: ['base > ours'] },
];

async function project(reply: unknown = { rewrites }) {
  const env = opsProject(
    {
      '.acadus/manifest.yaml': MANIFEST,
      'scripts/train.py': '',
      'results/m.json': '{"ours": 1, "base": 2}',
      'paper/main.tex': MAIN,
    },
    { extra: [registerConfigServices, registerAgentServices] },
  );
  const fake = new FakeAgentEngine();
  env.workspace.get(AgentEngineRegistryKey).register(fake);
  env.platform.fs.setFile(
    `${env.platform.env.homeDir}/.acadus/acadus.conf`,
    'acadus.agents.roles.rewrite.engine = "fake"\n',
  );
  fake.reply(JSON.stringify(reply));
  await env.workspace.get(ProvenanceGraphServiceKey).rebuild();
  return {
    ...env,
    fake,
    wording: env.workspace.get(WordingServiceKey),
    text: () => env.workspace.platform.fs.readText(env.abs('paper/main.tex')),
  };
}

describe('WordingService', () => {
  it('rewords every broken sentence in one call, the last one first', async () => {
    const p = await project();
    const { rewrites: proposed, failures, calls } = await p.wording.suggest();
    expect([calls, failures]).toEqual([1, []]);
    expect(proposed.map((r) => r.proposedSentence)).toEqual([
      '% acadus:holds ours < base\nWe lose to the baseline.',
      '% acadus:holds base > ours\nOur model comes second.',
    ]);
    expect(p.fake.lastJob).toMatchObject({ role: 'rewrite', kind: 'completion', effort: 'medium' });
    expect(p.fake.lastJob?.promptTemplate).toEqual({ id: 'text-wording.system', version: 1 });

    // Both can be written one after the other, and approving them accepts their rules.
    for (const rewrite of proposed) {
      expect(await tryApplyRewrite(p.workspace, rewrite)).toBeUndefined();
      await p.wording.acceptRulesOf(rewrite);
    }
    expect(await p.text()).toBe(
      MAIN.replace(
        '% acadus:holds ours > base\nOur model wins.',
        '% acadus:holds base > ours\nOur model comes second.',
      ).replace(
        '% acadus:holds ours > base\nWe beat the baseline.',
        '% acadus:holds ours < base\nWe lose to the baseline.',
      ),
    );
    const { rules } = await p.workspace.get(TextRuleServiceKey).check();
    expect(rules.map((r) => r.state)).toEqual(['holds', 'holds', 'needs_review']);
  });

  it('calls no model when every claim holds or none is picked', async () => {
    const p = await project();
    expect(await p.wording.suggest(() => false)).toEqual({ rewrites: [], failures: [], calls: 0 });
    expect(p.fake.lastJob).toBeUndefined();
  });

  it('names each sentence that got no proposal', async () => {
    const p = await project({
      rewrites: [{ sentence: 1, text: 'We win.', rules: ['ours > base'] }],
    });
    const { rewrites: proposed, failures } = await p.wording.suggest();
    expect(proposed).toEqual([]);
    expect(failures).toEqual([
      'paper/main.tex:5: The proposal states a claim that does not hold: ours > base.',
      'paper/main.tex:2: The model proposed no wording.',
    ]);
    p.fake.fail('no credit');
    expect((await p.wording.suggest()).failures[0]).toContain('no credit');
  });

  it('sends nothing when the AI backend is none', async () => {
    const p = await project();
    p.platform.settings.setRaw('acadus.ai.backend', 'none', 'user');
    await expect(p.wording.suggest()).rejects.toThrow('The AI backend is set to none');
  });

  it('parks proposals for an agent, and the rules then wait for the person', async () => {
    const p = await project();
    const outcome = await p.call('acadus_suggest_wording', {});
    const result = outcome.json as SuggestedWordingInfo;
    expectResultShape('acadus_suggest_wording', result);
    expect(result.rewrites.map((r) => [r.rewriteId, r.line])).toEqual([
      ['rw1', 4],
      ['rw2', 1],
    ]);
    const applied = (await p.call('acadus_apply_rewrite', { rewriteId: 'rw1' }))
      .json as RewriteDecision;
    expect(applied.applied).toBe(true);
    const { rules } = await p.workspace.get(TextRuleServiceKey).check();
    expect(rules.map((r) => r.state)).toEqual(['broken', 'needs_review', 'needs_review']);

    p.fake.reply(JSON.stringify({ rewrites: [{ ...rewrites[1], sentence: 1 }] }));
    const again = await p.call('acadus_suggest_wording', {
      rules: [{ file: 'paper/main.tex', line: 1 }],
    });
    // The new proposal takes the place of rw2.
    expect((again.json as SuggestedWordingInfo).rewrites.map((r) => r.rewriteId)).toEqual(['rw3']);
    const pending = await p.call('acadus_list_pending_rewrites', {});
    expect((pending.json as { rewrites: unknown[] }).rewrites).toHaveLength(1);

    const wrong = await p.call('acadus_suggest_wording', {
      rules: [{ file: 'paper/main.tex', line: 7 }],
    });
    expect(wrong.text).toContain('No broken rule at paper/main.tex:7.');
  });
});
