import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DISCUSS_ACTION_ID,
  DISCUSS_ACTION_TEXT,
  DiscussResultError,
  DiscussResultServiceKey,
  type ResultFacts,
  buildResultSeed,
  costText,
  discussConfirmationText,
  discussResult,
  discussResultHint,
  fourSignificantDigits,
  offerDiscussResult,
  sessionRoute,
} from '../../src/trajectory';
import { type KbTestWorkspace, kbWorkspace } from '../kb/support';
import { RESULT, recordedResultShow } from './fixtures';

const facts: ResultFacts = {
  resultId: RESULT,
  outcome: 'supports',
  statement: 'Depth 4 wins',
  tests: 'idea-depth-helps-j2mxzq@1',
};

async function withKb(
  options: { sessionSeed?: boolean; ideation?: boolean } = {},
): Promise<KbTestWorkspace> {
  const t = await kbWorkspace({
    fake: {
      version: '2.0.0',
      sessionSeed: options.sessionSeed ?? false,
      ideation: options.ideation ?? true,
    },
  });
  await mkdir(path.join(t.root, 'literature'), { recursive: true });
  await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  return t;
}

const service = (t: KbTestWorkspace) => t.workspace.get(DiscussResultServiceKey);

/** The "new questions" edge: a session about a result, with and without an acadus-kb that can seed it, and the cost question. Kotlin: `DiscussResultTest`. */
describe('DiscussResultService', () => {
  it('builds a seed with the statement, the outcome, the version and the aggregate', async () => {
    const t = await withKb();
    await t.fake.setResultShow(recordedResultShow());

    const seed = await service(t).seedText(facts);

    expect(
      seed.startsWith(
        `Result ${RESULT} tested idea-depth-helps-j2mxzq@1 ("Depth helps", version 1).`,
      ),
    ).toBe(true);
    expect(seed).toContain('Outcome: supports.');
    expect(seed).toContain('What it showed: Depth 4 wins');
    expect(seed).toContain('The idea as tested: Deeper models score higher.');
    expect(seed).toContain('Experiment sweep: aggregate over 8 runs in 4 configurations.');
    expect(seed).toContain('- depth=4,lr=0.1: acc mean 0.715 (n=2)');
    expect(seed.endsWith('how the idea should be stated?')).toBe(true);
    // `ideation say` reads a text that starts with "-" as an option.
    expect(seed[0]).toMatch(/[A-Za-z]/);
  });

  it('falls back to what the caller knows when acadus-kb cannot show the result', async () => {
    const t = await withKb();
    const seed = await service(t).seedText(facts);
    expect(seed.startsWith(`Result ${RESULT} tested idea-depth-helps-j2mxzq@1.`)).toBe(true);
    expect(seed).toContain('Outcome: supports.');
    expect(seed).toContain('What it showed: Depth 4 wins');
    expect(seed).not.toContain('Experiment');
  });

  it('gives an acadus-kb that cannot seed an empty session and sends nothing', async () => {
    const t = await withKb();
    await t.fake.setResultShow(recordedResultShow());

    const info = await service(t).start(facts);

    expect(info.sessionId).toBe('session-20261031-fake01');
    expect(info.seeded).toBe(false);
    expect(info.seedSent).toBe(false);
    expect(info.success).toBe(true);
    expect(info.route).toBe('x/ideation/session/session-20261031-fake01');
    expect(info.message).toContain('cannot seed');
    expect(info.message).toContain('calls a model');
    expect(await t.fake.sessionCalls()).toEqual([[`--title=Discuss ${RESULT}`]]);
    expect(await t.fake.sayCalls()).toEqual([]);
    expect(info.seedText.startsWith(`Result ${RESULT}`)).toBe(true);
  });

  it('stores the seed with the session when acadus-kb takes one, and sends nothing', async () => {
    const t = await withKb({ sessionSeed: true });
    await t.fake.setResultShow(recordedResultShow());

    const info = await service(t).start(facts);

    expect(info.seeded).toBe(true);
    expect(info.seedSent).toBe(false);
    expect(info.message).toContain('seeded with the result');
    const args = (await t.fake.sessionCalls())[0] ?? [];
    expect(args[0]).toBe(`--title=Discuss ${RESULT}`);
    expect(args[1]?.startsWith(`--seed=Result ${RESULT} tested`)).toBe(true);
    expect(await t.fake.sayCalls()).toEqual([]);
  });

  it('asks for the estimate of a turn with a dry run that calls no model', async () => {
    const t = await withKb();
    const estimate = await service(t).estimate('session-20261031-fake01', 'Result x');
    expect(estimate).toBeCloseTo(0.0649, 9);
    expect(await t.fake.sayCalls()).toEqual([]);
    expect((await t.fake.calls()).some((c) => c.includes('--plan'))).toBe(true);
  });

  it('has no estimate when acadus-kb gives none, and does not fail', async () => {
    const t = await withKb({ ideation: false });
    expect(await service(t).estimate('s', 'x')).toBeUndefined();
  });

  it('sends the seed as a turn with the seed as its text', async () => {
    const t = await withKb();
    const res = await service(t).sendSeed('session-20261031-fake01', 'Result x tested y.');
    expect(res.ok).toBe(true);
    expect(await t.fake.sayCalls()).toEqual([['session-20261031-fake01', 'Result x tested y.']]);
  });

  it('reports a turn acadus-kb refuses', async () => {
    const t = await withKb();
    const res = await service(t).sendSeed('session-20261031-fake01', 'FAILSAY');
    expect(res.ok).toBe(false);
    expect(res.failureMessage()).toBe('the model did not answer');
  });

  it('words the question so that it says a turn costs money and gives the estimate', () => {
    const text = discussConfirmationText(RESULT, 0.0649);
    expect(text).toContain('calls a model');
    expect(text).toContain('costs money');
    expect(text).toContain('about $0.06');
    expect(text).toContain(RESULT);
    expect(discussConfirmationText(RESULT, undefined)).toContain('could not estimate');
    expect(costText(0.125)).toBe('about $0.13');
    expect(costText(12)).toBe('about $12.00');
  });

  it('refuses a knowledge base without ideation', async () => {
    const t = await withKb({ ideation: false });
    expect(await service(t).problem()).toContain('no `ideation` command');
    const error = await service(t)
      .start(facts)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DiscussResultError);
    expect((error as Error).message).toContain('no `ideation` command');
    expect(await t.fake.sessionCalls()).toEqual([]);
  });

  it('reports a session that the knowledge base refuses and sends nothing', async () => {
    const t = await withKb();
    const error = await service(t)
      .start({ ...facts, resultId: 'result-NOSESSION-aaaaaa' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DiscussResultError);
    expect((error as Error).message).toContain('shared knowledge base');
    expect((error as Error).message).toContain('The session could not be started');
    expect(await t.fake.sayCalls()).toEqual([]);
  });

  it('refuses a server connection and a missing knowledge base folder', async () => {
    const t = await withKb();
    await t.settings.update('acadus.knowledgeBase.connection', 'server', 'workspace');
    expect(await service(t).problem()).toContain('server connection');
    const none = await kbWorkspace();
    expect(await service(none).problem()).toBeUndefined();
    const error = await service(none)
      .start(facts)
      .catch((e: unknown) => e);
    expect((error as Error).message).toContain('Set one up first');
  });

  it('names the session route and the hint', () => {
    expect(sessionRoute('session-x')).toBe('x/ideation/session/session-x');
    expect(discussResultHint(RESULT)).toBe(
      `To discuss this result in a new ideation session, call acadus_discuss_result with resultId ${RESULT}.`,
    );
  });
});

describe('discussResult flow', () => {
  function hooks(opened: string[]) {
    return { openRoute: (route: string) => void opened.push(route) };
  }

  it('starts and opens the session but sends nothing when the person says no', async () => {
    const t = await withKb();
    await t.fake.setResultShow(recordedResultShow());
    t.prompts.willConfirm(false).lenient();
    const opened: string[] = [];

    await discussResult(t.workspace, facts, hooks(opened));

    const asked = t.prompts.callsOf('confirm');
    expect(asked).toHaveLength(1);
    const options = asked[0]?.args as {
      message: string;
      level: string;
      title: string;
      confirmLabel: string;
      cancelLabel: string;
    };
    expect(options.level).toBe('cost');
    expect(options.message).toContain('calls a model');
    expect(options.message).toContain('about $0.06');
    expect(options.confirmLabel).toBe('Send');
    expect(options.cancelLabel).toBe('Not now');
    expect(await t.fake.sessionCalls()).toHaveLength(1);
    expect(await t.fake.sayCalls()).toEqual([]);
    expect(opened).toEqual(['x/ideation/session/session-20261031-fake01']);
    const notices = t.prompts.callsOf('notify').map((c) => (c.args as { message: string }).message);
    expect(notices).toEqual([
      'Discuss a result: Started session session-20261031-fake01 without the result in it. Nothing was sent.',
    ]);
    expect(t.prompts.progress[0]?.options.title).toBe(`Starting a session about ${RESULT}`);
  });

  it('sends the result as the first turn when the person says yes', async () => {
    const t = await withKb();
    await t.fake.setResultShow(recordedResultShow());
    t.prompts.willConfirm(true).lenient();
    const opened: string[] = [];

    await discussResult(t.workspace, facts, hooks(opened));

    expect(t.prompts.callsOf('confirm')).toHaveLength(1);
    const says = await t.fake.sayCalls();
    expect(says).toHaveLength(1);
    expect(says[0]?.[0]).toBe('session-20261031-fake01');
    expect(says[0]?.[1]?.startsWith(`Result ${RESULT} tested`)).toBe(true);
    // The session is opened at once and shown again after the turn.
    expect(opened).toEqual(Array(2).fill('x/ideation/session/session-20261031-fake01'));
    const notices = t.prompts.callsOf('notify').map((c) => (c.args as { message: string }).message);
    expect(notices.at(-1)).toBe(
      'Discuss a result: Sent the result as the first turn of session-20261031-fake01.',
    );
  });

  it('asks an acadus-kb that seeds nothing, and sends nothing', async () => {
    const t = await withKb({ sessionSeed: true });
    t.prompts.lenient();
    const opened: string[] = [];

    await discussResult(t.workspace, facts, hooks(opened));

    expect(t.prompts.callsOf('confirm')).toEqual([]);
    expect(await t.fake.sayCalls()).toEqual([]);
    expect(opened).toHaveLength(1);
    const notices = t.prompts.callsOf('notify').map((c) => (c.args as { message: string }).message);
    expect(notices).toEqual([expect.stringContaining('seeded with the result')]);
  });

  it('shows the reason and starts nothing when the knowledge base cannot do ideation', async () => {
    const t = await withKb({ ideation: false });
    t.prompts.lenient();
    const opened: string[] = [];

    await discussResult(t.workspace, facts, hooks(opened));

    const [call] = t.prompts.callsOf('notify');
    expect(call?.args).toMatchObject({ level: 'warning' });
    expect((call?.args as { message: string }).message).toContain('no `ideation` command');
    expect(opened).toEqual([]);
    expect(t.prompts.progress).toEqual([]);
  });

  it('reports a session that cannot be started as an error', async () => {
    const t = await withKb();
    t.prompts.lenient();
    await discussResult(t.workspace, { ...facts, resultId: 'result-NOSESSION-aaaaaa' }, hooks([]));
    const [call] = t.prompts.callsOf('notify');
    expect(call?.args).toMatchObject({ level: 'error' });
    expect(t.prompts.callsOf('confirm')).toEqual([]);
  });

  it('reports a turn that was not sent as an error and keeps the session', async () => {
    const t = await withKb();
    t.prompts.willConfirm(true).lenient();
    const opened: string[] = [];
    await discussResult(t.workspace, { ...facts, statement: 'FAILSAY' }, hooks(opened));
    const notices = t.prompts
      .callsOf('notify')
      .map((c) => c.args as { level: string; message: string });
    expect(notices.at(-1)).toEqual({
      level: 'error',
      message: 'Discuss a result: The turn was not sent: the model did not answer',
    });
    expect(opened).toHaveLength(1);
  });

  it('shows nothing when the person cancels the progress', async () => {
    const t = await withKb();
    t.prompts.lenient();
    t.prompts.willConfirm(() => {
      t.prompts.progress[0]?.cancel();
      return false;
    });
    await discussResult(t.workspace, facts, hooks([]));
    expect(t.prompts.progress[0]?.cancelled).toBe(true);
  });
});

describe('offerDiscussResult', () => {
  it('offers the discussion after a recorded result and runs it when the action is clicked', async () => {
    const t = await withKb();
    t.prompts.willNotify(DISCUSS_ACTION_ID).willConfirm(false).lenient();
    const opened: string[] = [];

    await offerDiscussResult(t.workspace, `Recorded ${RESULT}.`, facts, {
      openRoute: (r) => void opened.push(r),
    });

    const [offer] = t.prompts.callsOf('notify');
    expect(offer?.args).toEqual({
      level: 'info',
      message: `Result recorded: Recorded ${RESULT}.`,
      actions: [{ id: DISCUSS_ACTION_ID, label: DISCUSS_ACTION_TEXT }],
    });
    expect(DISCUSS_ACTION_TEXT).toBe('Discuss this result');
    expect(opened).toHaveLength(1);
    expect(await t.fake.sessionCalls()).toHaveLength(1);
  });

  it('does nothing more when the notification is ignored', async () => {
    const t = await withKb();
    t.prompts.lenient();
    await offerDiscussResult(t.workspace, 'x', facts, { openRoute: () => undefined });
    expect(t.prompts.callsOf('notify')).toHaveLength(1);
    expect(await t.fake.sessionCalls()).toEqual([]);
  });

  it('offers nothing after a failed recording', async () => {
    const t = await withKb();
    t.prompts.lenient();
    await offerDiscussResult(
      t.workspace,
      'Recording failed.',
      facts,
      { openRoute: () => undefined },
      'error',
    );
    const [call] = t.prompts.callsOf('notify');
    expect(call?.args).toEqual({ level: 'error', message: 'Result recorded: Recording failed.' });
    expect((call?.args as { actions?: unknown }).actions).toBeUndefined();
  });
});

describe('result seed', () => {
  it('prints four significant digits as BigDecimal does', () => {
    expect(fourSignificantDigits(0.715)).toBe('0.715');
    expect(fourSignificantDigits(0.71499999)).toBe('0.715');
    expect(fourSignificantDigits(12345.6)).toBe('12350');
    expect(fourSignificantDigits(100)).toBe('100');
    expect(fourSignificantDigits(1)).toBe('1');
    expect(fourSignificantDigits(0)).toBe('0');
    expect(fourSignificantDigits(-0.5)).toBe('-0.5');
    expect(fourSignificantDigits(1.235e-7)).toBe('0.0000001235');
    expect(fourSignificantDigits(0.1 + 0.2)).toBe('0.3');
    expect(fourSignificantDigits(2.0625)).toBe('2.063');
    expect(fourSignificantDigits(99999)).toBe('100000');
    expect(fourSignificantDigits(1e21)).toBe('1000000000000000000000');
    expect(fourSignificantDigits(Number.NaN)).toBeUndefined();
    expect(fourSignificantDigits(Number.POSITIVE_INFINITY)).toBeUndefined();
  });

  it('lists at most twelve configurations and says how many more there are', () => {
    const configurations = Array.from({ length: 15 }, (_, i) => ({
      key: `k=${i}`,
      metrics: {
        acc: { mean: 0.5 + i / 100, n: 2 },
        loss: { mean: 12345.678, n: 3 },
        odd: { mean: 'x' },
      },
    }));
    const seed = buildResultSeed(facts, {
      outcome: 'mixed',
      statement: 'It depends',
      tests: `acadus-kb:kb-2v1a5886hregby94f0xway64b8/idea-x-aaaaaa@2`,
      idea: { title: 'Idea X', statement_tested: 'X holds' },
      experiment: { id: 'sweep', aggregate: { configurations } },
      runs: [1, 2, 3],
    });
    const lines = seed.split('\n');
    expect(lines[0]).toBe(`Result ${RESULT} tested idea-x-aaaaaa@2 ("Idea X", version 2).`);
    expect(lines).toContain('Experiment sweep: aggregate over 3 runs in 15 configurations.');
    expect(lines.filter((l) => l.startsWith('- k='))).toHaveLength(12);
    expect(lines).toContain('- k=0: acc mean 0.5 (n=2); loss mean 12350 (n=3); odd mean ?');
    expect(lines).toContain('- and 3 more configurations.');
    expect(lines.at(-1)).toBe(
      'What new questions does this result raise, and does it change how the idea should be stated?',
    );
  });

  it('says "its" when the number of runs is unknown, and skips parts that are not there', () => {
    const seed = buildResultSeed({ resultId: 'result-x-aaaaaa' }, { experiment: { id: 'e' } });
    expect(seed).toBe(
      'Result result-x-aaaaaa.\nExperiment e: aggregate over its runs in 0 configurations.\nWhat new questions does this result raise, and does it change how the idea should be stated?',
    );
    expect(buildResultSeed({ resultId: 'r' }, undefined)).toBe(
      'Result r.\nWhat new questions does this result raise, and does it change how the idea should be stated?',
    );
  });

  it('starts with a letter, whatever the statement says', () => {
    const seed = buildResultSeed(
      { resultId: 'result-x-aaaaaa', statement: '-0.3 on the error', outcome: '--x' },
      undefined,
    );
    expect(seed[0]).toBe('R');
    expect(seed).toContain('What it showed: -0.3 on the error');
  });

  it('prefers the record of acadus-kb over the facts of the caller', () => {
    const seed = buildResultSeed(
      { resultId: 'r', outcome: 'supports', statement: 'caller', tests: 'idea-a-aaaaaa@1' },
      { outcome: 'contradicts', statement: 'record', tests: 'idea-b-bbbbbb@3' },
    );
    expect(seed).toContain('Outcome: contradicts.');
    expect(seed).toContain('What it showed: record');
    expect(seed).toContain('tested idea-b-bbbbbb@3');
  });
});
