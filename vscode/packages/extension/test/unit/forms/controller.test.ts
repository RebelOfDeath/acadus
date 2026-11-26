import { describe, expect, it } from 'vitest';
import type { FormHostMessage } from '@acadus/webview-ui/src/forms/protocol';
import type { FormInit } from '@acadus/webview-ui/src/forms/types';
import { FormController } from '../../../src/forms/FormController';
import { initializePreviewReply } from '../../../src/forms/preview';
import { DEFAULT_TEMPLATES } from '../../../src/forms/templates';

const init: FormInit = {
  kind: 'recordResult',
  title: 'T',
  data: { experimentId: 'e', idea: '', finished: 1, planned: 2, outcomes: ['a'] },
};

function setup(handlers?: Record<string, (args: unknown) => unknown>) {
  const posted: FormHostMessage[] = [];
  const finished: unknown[] = [];
  const controller = new FormController(init, {
    ...(handlers ? { handlers } : {}),
    post: (m) => posted.push(m),
    onFinish: (v) => finished.push(v),
  });
  return { controller, posted, finished };
}

describe('FormController', () => {
  it('sends the form on ready', () => {
    const { controller, posted } = setup();
    controller.handle({ type: 'ready' });
    expect(posted).toEqual([{ type: 'init', init }]);
  });

  it('finishes once with the submitted values, or undefined on cancel', () => {
    const a = setup();
    a.controller.handle({ type: 'submit', values: { x: 1 } });
    a.controller.handle({ type: 'cancel' });
    expect(a.finished).toEqual([{ x: 1 }]);
    const b = setup();
    b.controller.handle({ type: 'cancel' });
    expect(b.finished).toEqual([undefined]);
  });

  it('answers requests by id, with results and with errors', async () => {
    const { controller, posted } = setup({
      double: (n) => (n as number) * 2,
      later: async () => 'done',
      boom: () => {
        throw new Error('exploded');
      },
    });
    controller.handle({ type: 'request', id: 1, name: 'double', args: 4 });
    controller.handle({ type: 'request', id: 2, name: 'later' });
    controller.handle({ type: 'request', id: 3, name: 'boom' });
    controller.handle({ type: 'request', id: 4, name: 'missing' });
    await new Promise((r) => setTimeout(r, 10));
    const byId = Object.fromEntries(posted.map((m) => [(m as { id: number }).id, m]));
    expect(byId[1]).toEqual({ type: 'response', id: 1, result: 8 });
    expect(byId[2]).toEqual({ type: 'response', id: 2, result: 'done' });
    expect(byId[3]).toEqual({ type: 'response', id: 3, error: 'exploded' });
    expect(byId[4]).toMatchObject({ id: 4, error: 'Unknown request: missing' });
  });

  it('does not answer after the form finished', async () => {
    const { controller, posted } = setup({
      slow: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return 1;
      },
    });
    controller.handle({ type: 'request', id: 1, name: 'slow' });
    controller.cancel();
    await new Promise((r) => setTimeout(r, 20));
    expect(posted).toEqual([]);
  });

  it('sends a refresh event until it finished', () => {
    const { controller, posted } = setup();
    controller.refresh();
    controller.cancel();
    controller.refresh();
    expect(posted).toEqual([{ type: 'event', name: 'refresh' }]);
  });
});

describe('initializePreviewReply', () => {
  const values = {
    manuscriptRoot: '',
    paperTemplate: 'acm',
    createExampleProducer: true,
    initGit: false,
    appendRequirements: true,
    gitignoreArtifacts: false,
    connectOverleaf: true,
  };

  it('asks the scaffold with the effective root and classifies the entries against the folder', async () => {
    const seen: unknown[] = [];
    const reply = await initializePreviewReply(
      {
        entries: async (o) => {
          seen.push(o);
          return ['.acadus/', 'CLAUDE.md (appended)', 'paper/acmart.cls'];
        },
        exists: async (p) => p === 'CLAUDE.md',
      },
      values,
      DEFAULT_TEMPLATES,
    );
    expect(seen[0]).toMatchObject({
      manuscriptRoot: 'paper',
      paperTemplate: 'acm',
      createExampleProducer: true,
    });
    expect(reply).toEqual({
      create: ['.acadus/', 'paper/acmart.cls'],
      extend: ['CLAUDE.md'],
      keep: [],
    });
  });

  it('answers undefined (Preview unavailable) when the dry run throws or the request is malformed', async () => {
    const failing = {
      entries: async () => {
        throw new Error('no');
      },
      exists: async () => false,
    };
    expect(await initializePreviewReply(failing, values, DEFAULT_TEMPLATES)).toBeUndefined();
    expect(
      await initializePreviewReply(
        { entries: async () => [], exists: async () => false },
        'junk',
        DEFAULT_TEMPLATES,
      ),
    ).toBeUndefined();
  });
});
