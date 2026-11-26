import { describe, expect, it } from 'vitest';
import { ScriptedPrompts } from '@acadus/core/testing';
import {
  confirmExperimentStart,
  experimentStartMessage,
} from '../../../src/forms/experimentConfirm';

describe('confirmExperimentStart (IDX-08)', () => {
  const input = { experimentId: 'calibration-sweep', plan: 'Plans 8 runs on 2 targets.' };

  it('asks "Run experiment <id>" with the plan, the warnings and "Start it?"', async () => {
    const prompts = new ScriptedPrompts().willConfirm(true);
    const answer = await confirmExperimentStart(prompts, {
      ...input,
      warnings: ['Target gpu is slow.'],
    });
    expect(answer).toEqual({ start: true, rerun: false });
    expect(prompts.callsOf('confirm')[0]?.args).toMatchObject({
      title: 'Run experiment calibration-sweep',
      message: 'Plans 8 runs on 2 targets.\n\nTarget gpu is slow.\n\nStart it?',
      confirmLabel: 'Start',
      cancelLabel: 'Cancel',
    });
  });

  it('does not start when the user cancels', async () => {
    expect(await confirmExperimentStart(new ScriptedPrompts().willConfirm(false), input)).toEqual({
      start: false,
      rerun: false,
    });
  });

  it('uses the rerun wording when every run already finished, and a yes starts with rerun', async () => {
    const prompts = new ScriptedPrompts().willConfirm(true);
    const answer = await confirmExperimentStart(prompts, { ...input, everyRunFinished: true });
    expect(answer).toEqual({ start: true, rerun: true });
    expect((prompts.callsOf('confirm')[0]?.args as { message: string }).message).toContain(
      'Every run already finished at this commit. Start anyway to run them all again?',
    );
    expect((prompts.callsOf('confirm')[0]?.args as { message: string }).message).not.toContain(
      'Start it?',
    );
  });

  it('does not rerun when the user declines the rerun question', async () => {
    const prompts = new ScriptedPrompts().willConfirm(false);
    expect(await confirmExperimentStart(prompts, { ...input, everyRunFinished: true })).toEqual({
      start: false,
      rerun: false,
    });
  });

  it('leaves out an empty plan or blank warnings', () => {
    expect(experimentStartMessage({ experimentId: 'e', plan: '', warnings: ['  '] })).toBe(
      'Start it?',
    );
  });
});
