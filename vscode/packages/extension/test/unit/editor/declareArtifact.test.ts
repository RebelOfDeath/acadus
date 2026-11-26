import { describe, expect, it } from 'vitest';
import { ScriptedPrompts } from '@acadus/core/testing';
import { declareArtifactSteps, producerIdOf } from '../../../src/editor/declareArtifact';

const FIGURE = { kind: 'figure' as const, path: 'figures/loss.png', suggestedId: 'fig_loss' };
const VALUE = { kind: 'value' as const, path: 'results/m.json', suggestedId: 'm' };

describe('declareArtifactSteps (PRV-18)', () => {
  it('starts every field with the default of the plugin dialog', async () => {
    const prompts = new ScriptedPrompts()
      .willInput((options) => options.value)
      .willInput((options) => options.value)
      .willPick((items) => items.find((item) => item.picked)?.value)
      .willInput((options) => options.value)
      .willInput('');
    const answers = await declareArtifactSteps(prompts, FIGURE, 'scripts/train.py');
    expect(answers).toEqual({
      producerId: 'train',
      artifact: {
        id: 'fig_loss',
        kind: 'figure',
        path: 'figures/loss.png',
        selector: null,
        format: null,
      },
      extraInputs: [],
    });
    // A figure has no selector and no format step: producer, id, kind, path, extra inputs.
    expect(prompts.calls.map((call) => call.method)).toEqual([
      'input',
      'input',
      'pick',
      'input',
      'input',
    ]);
  });

  it('asks for selector and format of a value and splits the extra inputs', async () => {
    const prompts = new ScriptedPrompts()
      .willInput('train')
      .willInput('acc')
      .willPick('value')
      .willInput(' results/metrics.json ')
      .willInput(' $.accuracy ')
      .willInput('.2%')
      .willInput('data/a.csv, data/b.csv ,, ');
    const answers = await declareArtifactSteps(prompts, VALUE, 'scripts/train.py');
    expect(answers?.artifact).toEqual({
      id: 'acc',
      kind: 'value',
      path: 'results/metrics.json',
      selector: '$.accuracy',
      format: '.2%',
    });
    expect(answers?.extraInputs).toEqual(['data/a.csv', 'data/b.csv']);
  });

  it('writes null for a blank selector and format', async () => {
    const prompts = new ScriptedPrompts()
      .willInput('')
      .willInput('m')
      .willPick('value')
      .willInput('results/m.json')
      .willInput('')
      .willInput('')
      .willInput('');
    const answers = await declareArtifactSteps(prompts, VALUE, 'a/b.py');
    expect(answers?.producerId).toBe('');
    expect(answers?.artifact.selector).toBeNull();
    expect(answers?.artifact.format).toBeNull();
  });

  it.each([0, 1, 2, 3])('cancels everything when step %i is dismissed', async (step) => {
    const answers: (string | undefined)[] = ['train', 'acc', 'value', 'results/m.json'];
    const prompts = new ScriptedPrompts();
    answers.forEach((answer, index) => {
      const given = index === step ? undefined : answer;
      if (index === 2) prompts.willPick(given);
      else prompts.willInput(given);
    });
    expect(await declareArtifactSteps(prompts, VALUE, 'scripts/train.py')).toBeUndefined();
  });

  it('refuses ids that the manifest schema rejects, and an empty path', async () => {
    const prompts = new ScriptedPrompts().willInput((options) => {
      expect(options.validate?.('not valid')).toBeDefined();
      expect(options.validate?.('ok_1')).toBeUndefined();
      expect(options.validate?.('')).toBeUndefined();
      return undefined;
    });
    await declareArtifactSteps(prompts, VALUE, 'x.py');
    const second = new ScriptedPrompts().willInput('p').willInput((options) => {
      expect(options.validate?.('')).toBeDefined();
      expect(options.validate?.('a b')).toBeDefined();
      return undefined;
    });
    await declareArtifactSteps(second, VALUE, 'x.py');
    const fourth = new ScriptedPrompts()
      .willInput('p')
      .willInput('a')
      .willPick('value')
      .willInput((options) => {
        expect(options.validate?.('  ')).toBeDefined();
        return undefined;
      });
    await declareArtifactSteps(fourth, VALUE, 'x.py');
  });
});

describe('producerIdOf', () => {
  it('is the file name without .py', () => {
    expect(producerIdOf('scripts/train.py')).toBe('train');
    expect(producerIdOf('train.py')).toBe('train');
    expect(producerIdOf('a/b/c.txt')).toBe('c.txt');
    expect(producerIdOf('dir with space/ünï.py')).toBe('ünï');
  });
});
