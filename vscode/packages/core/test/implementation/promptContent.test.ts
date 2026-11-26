import { describe, expect, it } from 'vitest';
import { createPromptTemplate, loadPromptTemplate } from '../../src/implementation';
import { InMemoryResources, sourceResources } from '../../src/testing';

const resources = sourceResources();

describe('the plan and implement prompts', () => {
  it('the implement prompt states the rules', async () => {
    const text = (await loadPromptTemplate(resources, 'implement')).text.toLowerCase();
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
    const implement = await loadPromptTemplate(resources, 'implement');
    const plan = await loadPromptTemplate(resources, 'plan');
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
      const { text } = await loadPromptTemplate(resources, id);
      expect(
        text.includes('—') || text.includes('–') || text.includes(' -- '),
        `${id} has a dash`,
      ).toBe(false);
    }
  });
});

describe('prompt templates', () => {
  it('render replaces each placeholder and never searches the values again', () => {
    const template = createPromptTemplate('t', 1, 'a {{x}} b {{y_2}} c {{x}}');
    expect(template.render({ x: '{{y_2}}', y_2: 'Y' })).toBe('a {{y_2}} b Y c {{y_2}}');
  });

  it('a placeholder without a value throws the documented message', () => {
    const template = createPromptTemplate('plan', 1, 'needs {{missing}}');
    expect(() => template.render({})).toThrow(
      'Prompt template plan v1 needs a value for {{missing}}',
    );
    expect(() => template.render()).toThrow('{{missing}}');
  });

  it('a value of the empty string is a value; inherited object keys are not', () => {
    const template = createPromptTemplate('t', 2, '[{{a}}][{{toString}}]');
    expect(() => template.render({ a: '' })).toThrow('{{toString}}');
    expect(template.render({ a: '', toString: 'x' })).toBe('[][x]');
  });

  it('text without placeholders and braces that are not placeholders stay as they are', () => {
    const template = createPromptTemplate('t', 1, '{ {x} } {{1a}} {{ a }} {{a-b}}');
    expect(template.render()).toBe('{ {x} } {{1a}} {{ a }} {{a-b}}');
  });

  it('loads the current version from the index and an explicit version', async () => {
    const files = new InMemoryResources({
      'prompts/index.properties': '# comment\nplan = 2\n\nimplement=1\n',
      'prompts/plan/v1.txt': 'one',
      'prompts/plan/v2.txt': 'two',
    });
    expect((await loadPromptTemplate(files, 'plan')).text).toBe('two');
    expect((await loadPromptTemplate(files, 'plan', 1)).text).toBe('one');
  });

  it('says what is missing', async () => {
    const files = new InMemoryResources({
      'prompts/index.properties': 'plan=3\n',
      'prompts/plan/v1.txt': 'one',
    });
    await expect(loadPromptTemplate(files, 'nope')).rejects.toThrow(
      'No prompt template named nope',
    );
    await expect(loadPromptTemplate(files, 'plan')).rejects.toThrow(
      'Prompt template plan has no version 3',
    );
    await expect(loadPromptTemplate(new InMemoryResources({}), 'plan')).rejects.toThrow(
      'No prompt template named plan',
    );
  });
});
