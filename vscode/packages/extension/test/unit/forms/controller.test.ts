import { describe, expect, it } from 'vitest';
import type { FormInit } from '@acadus/webview-ui/forms';
import { FormController, type FormHandlers } from '../../../src/forms/FormController';
import { initializePreviewReply } from '../../../src/forms/preview';
import { DEFAULT_TEMPLATES } from '../../../src/forms/templates';
import { fakeWebview, quietEnvironment } from '../fakeWebview';

const init: FormInit = {
  kind: 'recordResult',
  title: 'T',
  data: { experimentId: 'e', idea: '', finished: 1, planned: 2, outcomes: ['a'] },
};

function setup(handlers?: FormHandlers) {
  const page = fakeWebview();
  const finished: unknown[] = [];
  const controller = new FormController(page.webview, quietEnvironment, init, {
    ...(handlers ? { handlers } : {}),
    onFinish: (v) => finished.push(v),
  }).start();
  return { controller, page, finished };
}

describe('FormController', () => {
  it('sends the form on ready', async () => {
    const { page } = setup();
    page.notify('ready');
    await page.flush();
    expect(page.events('init')).toEqual([{ type: 'event', name: 'init', payload: init }]);
  });

  it('finishes once with the submitted values, or undefined on cancel', () => {
    const a = setup();
    a.page.notify('submit', { values: { x: 1 } });
    a.page.notify('cancel');
    expect(a.finished).toEqual([{ x: 1 }]);
    const b = setup();
    b.page.notify('cancel');
    expect(b.finished).toEqual([undefined]);
  });

  it('answers the requests a form is given handlers for, with results and with errors', async () => {
    const { page } = setup({
      preview: (values) => ({ create: [JSON.stringify(values)], extend: [], keep: [] }),
      listSkills: async () => [],
      installSkill: async () => {
        throw new Error('exploded');
      },
    });
    expect(await page.request('preview', { a: 1 })).toMatchObject({
      ok: true,
      result: { create: ['{"a":1}'] },
    });
    expect(await page.request('listSkills')).toMatchObject({ ok: true, result: [] });
    expect(await page.request('installSkill', { id: 'x' })).toMatchObject({
      ok: false,
      error: { message: 'exploded' },
    });
  });

  it('refuses a request the form was not given a handler for, and a skill request without an id', async () => {
    const { page } = setup({ installSkill: async () => [] });
    expect(await page.request('refresh')).toMatchObject({
      ok: false,
      error: { code: 'unsupported' },
    });
    expect(await page.request('installSkill', {})).toMatchObject({
      ok: false,
      error: { code: 'bad-request' },
    });
    expect(await page.request('nonsense')).toMatchObject({
      ok: false,
      error: { code: 'unknown-method' },
    });
  });

  it('refuses commands that are not Acadus commands', async () => {
    const { page } = setup();
    expect(await page.request('command', { id: 'workbench.action.quit' })).toMatchObject({
      ok: false,
      error: { code: 'command-refused' },
    });
  });

  it('pushes a refresh event until it finished', async () => {
    const { page, controller } = setup();
    controller.refreshView();
    controller.cancel();
    controller.refreshView();
    await page.flush();
    expect(page.events('refresh')).toHaveLength(1);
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
