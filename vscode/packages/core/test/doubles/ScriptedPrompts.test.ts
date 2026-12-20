import { describe, expect, it } from 'vitest';
import { ScriptedPrompts } from '../../src/testing';

describe('ScriptedPrompts', () => {
  it('answers from the script in order and records the calls', async () => {
    const prompts = new ScriptedPrompts().willConfirm(true).willConfirm(false);
    expect(await prompts.confirm({ title: 't', message: 'm', level: 'cost' })).toBe(true);
    expect(await prompts.confirm({ title: 't2', message: 'm2' })).toBe(false);
    expect(prompts.callsOf('confirm').map((c) => c.args)).toEqual([
      { title: 't', message: 'm', level: 'cost' },
      { title: 't2', message: 'm2' },
    ]);
    expect(prompts.callsOf('confirm').map((c) => c.answer)).toEqual([true, false]);
  });

  it('throws for a prompt nobody scripted, naming it, and still records the call', async () => {
    const prompts = new ScriptedPrompts();
    await expect(prompts.confirm({ title: 'Run it?', message: 'sure' })).rejects.toThrow(
      /Unscripted prompt: confirm.*willConfirm/,
    );
    expect(prompts.calls).toHaveLength(1);
  });

  it('answers unscripted prompts with the safe default when lenient', async () => {
    const prompts = new ScriptedPrompts().lenient();
    expect(await prompts.confirm({ title: 't', message: 'm' })).toBe(false);
    expect(await prompts.pick([], { title: 't' })).toBeUndefined();
    expect(await prompts.pickMany([], { title: 't' })).toBeUndefined();
    expect(await prompts.input({ title: 't' })).toBeUndefined();
    expect(await prompts.notify({ level: 'info', message: 'm' })).toBeUndefined();
    expect(await prompts.review({ title: 't', files: [] })).toBeUndefined();
    expect(await prompts.approveDiff({ title: 't', original: 'a', proposed: 'b' })).toBe(false);
  });

  it('picks by value, by function over the items, and dismisses with undefined', async () => {
    const items = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ];
    const prompts = new ScriptedPrompts()
      .willPick('b')
      .willPick((offered) => offered[0]?.value)
      .willPick(undefined)
      .willPickMany(['a', 'b'])
      .willPickMany(() => []);
    expect(await prompts.pick(items, { title: 't' })).toBe('b');
    expect(await prompts.pick(items, { title: 't' })).toBe('a');
    expect(await prompts.pick(items, { title: 't' })).toBeUndefined();
    expect(await prompts.pickMany(items, { title: 't' })).toEqual(['a', 'b']);
    expect(await prompts.pickMany(items, { title: 't' })).toEqual([]);
  });

  it('answers input, notify actions, review and diff approval', async () => {
    const prompts = new ScriptedPrompts()
      .willInput('token')
      .willNotify('retry')
      .willReview((request) => ({
        files: request.files.map((f) => ({
          path: f.path,
          content: f.incoming,
          hunks: [],
          accepted: true,
        })),
      }))
      .willApproveDiff((options) => options.proposed.length > 3);
    expect(await prompts.input({ title: 'Token', password: true })).toBe('token');
    expect(
      await prompts.notify({
        level: 'error',
        message: 'failed',
        actions: [{ id: 'retry', label: 'Retry' }],
      }),
    ).toBe('retry');
    const reviewed = await prompts.review({
      title: 'r',
      files: [{ path: 'a.tex', current: 'x', incoming: 'y' }],
    });
    expect(reviewed?.files[0]?.content).toBe('y');
    expect(await prompts.approveDiff({ title: 'd', original: 'a', proposed: 'abcd' })).toBe(true);
  });

  it('counts answers that were not used', async () => {
    const prompts = new ScriptedPrompts().willConfirm(true).willInput('x');
    await prompts.confirm({ title: 't', message: 'm' });
    expect(prompts.unusedAnswers).toBe(1);
  });

  it('runs work under a recorded progress display that the test can cancel', async () => {
    const prompts = new ScriptedPrompts();
    const result = await prompts.withProgress(
      { title: 'Compiling' },
      async ({ progress, token }) => {
        progress.report({ message: 'step 1' });
        prompts.progress[0]?.cancel();
        progress.report({ message: 'step 2', increment: 50 });
        return token.isCancellationRequested ? 'cancelled' : 'done';
      },
    );
    expect(result).toBe('cancelled');
    expect(prompts.progress[0]?.reports).toEqual([
      { message: 'step 1' },
      { message: 'step 2', increment: 50 },
    ]);
    expect(prompts.progress[0]?.options.title).toBe('Compiling');
    expect(prompts.progress[0]?.cancelled).toBe(true);
  });

  it('passes a rejection of the work through', async () => {
    const prompts = new ScriptedPrompts();
    await expect(
      prompts.withProgress({ title: 't' }, () => Promise.reject(new Error('work failed'))),
    ).rejects.toThrow('work failed');
  });
});
