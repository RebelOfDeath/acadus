import { describe, expect, it } from 'vitest';
import { TextCheckServiceKey, type TextFinding } from '@acadus/core';
import { createTestWorkspace, RecordingLogger } from '@acadus/core/testing';
import { reviewFindings } from '../../../src/editor/textCheckCommands';
import { Notifications } from '../../../src/notifications';
import type { AcadusShell } from '../../../src/shell/AcadusShell';

const finding = (id: string, state: TextFinding['state'], rule = `${id} > 1`): TextFinding => ({
  id,
  file: 'paper/main.tex',
  line: 3,
  sentence: `Sentence of ${id}.`,
  rule,
  claim: `claim of ${id}`,
  state,
  values: `${id} is 0`,
});

function setup() {
  const applied: string[] = [];
  const dismissed: string[] = [];
  const { workspace, platform } = createTestWorkspace({
    root: '/p',
    registrations: [
      (registry) =>
        registry.register(
          TextCheckServiceKey,
          () =>
            ({
              apply: (list: TextFinding[]) => {
                applied.push(...list.map((f) => f.id));
                return Promise.resolve({ applied: list, skipped: [] });
              },
              dismiss: (list: TextFinding[]) => {
                dismissed.push(...list.map((f) => f.id));
                return Promise.resolve();
              },
            }) as never,
        ),
    ],
  });
  const notifications = new Notifications({
    prompts: platform.prompts,
    log: new RecordingLogger(),
    runCommand: () => Promise.resolve(undefined),
    openFile: () => Promise.resolve(),
  });
  const shell = { platform, notifications } as unknown as AcadusShell;
  return { workspace, platform, shell, applied, dismissed };
}

describe('the review of proposed rules', () => {
  it('lists broken claims first, writes the ticked rules and turns the others down', async () => {
    const t = setup();
    t.platform.prompts.willPickMany(['b']).lenient();
    await reviewFindings(t.shell, t.workspace, [finding('a', 'holds'), finding('b', 'broken')]);
    const items = t.platform.prompts.callsOf('pickMany')[0]?.args as {
      value: string;
      description: string;
      picked?: boolean;
    }[];
    const listed = JSON.stringify(items);
    expect(listed.indexOf('b > 1')).toBeLessThan(listed.indexOf('a > 1'));
    expect(listed).toContain('does not hold: b is 0');
    expect(listed).not.toContain('"picked":true');
    expect([t.applied, t.dismissed]).toEqual([['b'], ['a']]);
  });

  it('decides nothing when the list is closed', async () => {
    const t = setup();
    t.platform.prompts.willPickMany(undefined).lenient();
    await reviewFindings(t.shell, t.workspace, [finding('a', 'holds')]);
    expect([t.applied, t.dismissed]).toEqual([[], []]);
  });

  it('warns about a claim without a rule and never offers it as one', async () => {
    const t = setup();
    t.platform.prompts.willNotify('dismiss-claims').lenient();
    await reviewFindings(t.shell, t.workspace, [finding('a', 'unverified', '')]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(t.platform.prompts.callsOf('pickMany')).toEqual([]);
    expect(t.dismissed).toEqual(['a']);
  });
});
