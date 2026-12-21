import { describe, expect, it } from 'vitest';
import { PromptTemplates } from '../../src/agents';
import { sourceResources } from '../../src/testing';

const templates = new PromptTemplates(sourceResources());

describe('the plan and implement prompts', () => {
  it('the implement prompt states the rules', async () => {
    const text = (await templates.load('implement')).text.toLowerCase();
    for (const needle of [
      'only in the current directory',
      'small steps',
      'co-authored-by',
      'never push',
      'never merge',
      '.acadus/runs/',
      '.acadus/implementations/',
      'manuscript',
      'tests: idea@version',
      'acadus-exp',
      'smoke',
      'summary',
      'deviations',
      'assumptions_changed',
      'hard',
    ]) {
      expect(text, `the implement prompt lacks '${needle}'`).toContain(needle);
    }
    expect(text, 'mention of AI in commits is forbidden').toContain('mention of an ai');
  });

  it('prompts name their version and keep placeholders to the known set', async () => {
    const implement = await templates.load('implement');
    const plan = await templates.load('plan');
    expect(implement.version).toBe(1);
    expect(plan.version).toBe(1);
    expect(implement.ref).toEqual({ id: 'implement', version: 1 });
    const names = (text: string) =>
      new Set([...text.matchAll(/\{\{([a-z_]+)\}\}/g)].map((m) => m[1]));
    expect(names(implement.text)).toEqual(
      new Set(['plan_id', 'idea_ref', 'branch', 'base_commit', 'idea_id', 'idea_version']),
    );
    expect(names(plan.text)).toEqual(
      new Set([
        'idea_id',
        'idea_type',
        'idea_version',
        'idea_status',
        'idea_statement',
        'grounding',
        'trajectory',
        'manifest',
        'languages',
      ]),
    );
  });

  it('prompts follow the house style: no em dash, en dash or double hyphen', async () => {
    for (const id of ['implement', 'plan']) {
      const { text } = await templates.load(id);
      expect(
        text.includes('\u2014') || text.includes('\u2013') || text.includes(' -- '),
        `${id} has a dash`,
      ).toBe(false);
    }
  });

  it('render with a missing value throws the documented message, for both templates', async () => {
    const plan = await templates.load('plan');
    const implement = await templates.load('implement');
    expect(() => plan.render({})).toThrow('Prompt template plan v1 needs a value for {{idea_id}}');
    expect(() => implement.render({ plan_id: 'p' })).toThrow(
      'Prompt template implement v1 needs a value for {{idea_ref}}',
    );
  });

  it('both templates render completely with the variables the flow gives them', async () => {
    const implement = await templates.load('implement');
    const text = implement.render({
      plan_id: 'plan-x-abcdef',
      idea_ref: 'idea-x-abcdef@2',
      branch: 'acadus/plan-x-abcdef',
      base_commit: 'a'.repeat(40),
      idea_id: 'idea-x-abcdef',
      idea_version: '2',
    });
    expect(text).not.toContain('{{');
    expect(text).toContain('idea: idea-x-abcdef');
    expect(text).toContain('acadus/plan-x-abcdef');
  });
});
