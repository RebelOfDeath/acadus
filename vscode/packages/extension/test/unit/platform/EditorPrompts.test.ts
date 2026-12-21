import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, OPEN_SETTINGS_ACTION } from '@acadus/core';
import {
  confirmationText,
  EditorPrompts,
  notificationText,
  progressText,
} from '../../../src/platform/EditorPrompts';
import type {
  DiffText,
  InputRequest,
  MessageRequest,
  ProgressReport,
  ProgressRequest,
  QuickPickRequest,
  WindowPort,
} from '../../../src/platform/WindowPort';
import type { CancellationToken, ReviewRequest } from '@acadus/core';

class FakeWindow implements WindowPort {
  readonly messages: MessageRequest[] = [];
  readonly picks: QuickPickRequest[] = [];
  readonly inputs: InputRequest[] = [];
  readonly diffs: { title: string; original: DiffText; proposed: DiffText }[] = [];
  readonly logs: { level: string; message: string }[] = [];
  readonly progressRequests: ProgressRequest[] = [];
  readonly progressReports: ProgressReport[] = [];
  /** What the user answers next. */
  messageAnswers: (string | undefined)[] = [];
  pickAnswers: (readonly number[] | undefined)[] = [];
  inputAnswers: (string | undefined)[] = [];
  readonly source = new CancellationTokenSource();

  showMessage(request: MessageRequest): Promise<string | undefined> {
    this.messages.push(request);
    return Promise.resolve(this.messageAnswers.shift());
  }
  showQuickPick(request: QuickPickRequest): Promise<readonly number[] | undefined> {
    this.picks.push(request);
    return Promise.resolve(this.pickAnswers.shift());
  }
  showInput(request: InputRequest): Promise<string | undefined> {
    this.inputs.push(request);
    return Promise.resolve(this.inputAnswers.shift());
  }
  withProgress<T>(
    request: ProgressRequest,
    work: (report: (value: ProgressReport) => void, token: CancellationToken) => Promise<T>,
  ): Promise<T> {
    this.progressRequests.push(request);
    return work((value) => this.progressReports.push(value), this.source.token);
  }
  showDiff(title: string, original: DiffText, proposed: DiffText): Promise<void> {
    this.diffs.push({ title, original, proposed });
    return Promise.resolve();
  }
  log(level: 'info' | 'warn' | 'error', message: string): void {
    this.logs.push({ level, message });
  }
}

function create() {
  const window = new FakeWindow();
  return { window, prompts: new EditorPrompts(window) };
}

describe('text helpers', () => {
  it('builds the modal text of a confirmation with the title as the headline', () => {
    expect(confirmationText({ title: 'Implement plan', message: 'Start an agent?' })).toEqual({
      message: 'Implement plan',
      detail: 'Start an agent?',
    });
    expect(
      confirmationText({ title: 'T', message: 'Question', detail: 'What happens.' }).detail,
    ).toBe('Question\n\nWhat happens.');
    expect(confirmationText({ title: 'T', message: '' })).toEqual({ message: 'T' });
  });

  it('joins a notification message and its detail as two sentences', () => {
    expect(notificationText({ message: 'a' })).toBe('a');
    expect(notificationText({ message: 'a', detail: 'b' })).toBe('a. b');
    expect(notificationText({ message: 'Done.', detail: 'More.' })).toBe('Done. More.');
    expect(notificationText({ message: 'Why?', detail: ' ' })).toBe('Why?');
  });

  it('joins progress message and detail', () => {
    expect(progressText({ message: 'Compiling', detail: 'main.tex' })).toBe('Compiling (main.tex)');
    expect(progressText({ message: 'Compiling' })).toBe('Compiling');
    expect(progressText({ detail: 'x' })).toBe('x');
    expect(progressText({})).toBeUndefined();
  });
});

describe('EditorPrompts.confirm', () => {
  it('is a modal with the confirm button first and resolves true for it', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['Send'];
    const answer = await prompts.confirm({
      title: 'Send the result',
      message: 'Sends 1 turn.',
      confirmLabel: 'Send',
      cancelLabel: 'Not now',
    });
    expect(answer).toBe(true);
    expect(window.messages[0]).toMatchObject({
      modal: true,
      severity: 'info',
      message: 'Send the result',
      detail: 'Sends 1 turn.',
      buttons: [{ title: 'Send' }, { title: 'Not now', closes: true }],
    });
  });

  it('resolves false for the cancel button and for dismissing', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['Cancel', undefined];
    expect(await prompts.confirm({ title: 't', message: 'm' })).toBe(false);
    expect(await prompts.confirm({ title: 't', message: 'm' })).toBe(false);
  });

  it('uses the defaults OK and Cancel', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['OK'];
    expect(await prompts.confirm({ title: 't', message: 'm' })).toBe(true);
    expect(window.messages[0]?.buttons.map((b) => b.title)).toEqual(['OK', 'Cancel']);
  });

  it('shows a warning icon for cost and danger, and lists cancel first for danger so it is the default', async () => {
    const { window, prompts } = create();
    window.messageAnswers = [undefined, undefined];
    await prompts.confirm({ title: 't', message: 'Costs about $2.00', level: 'cost' });
    await prompts.confirm({ title: 't', message: 'm', level: 'danger', confirmLabel: 'Delete' });
    expect(window.messages[0]).toMatchObject({ severity: 'warning' });
    expect(window.messages[0]?.buttons[0]?.title).toBe('OK');
    expect(window.messages[1]).toMatchObject({ severity: 'warning' });
    expect(window.messages[1]?.buttons).toEqual([
      { title: 'Cancel', closes: true },
      { title: 'Delete' },
    ]);
  });

  it('keeps the amount of a cost confirmation in the text the user reads', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['OK'];
    await prompts.confirm({
      title: 'Send',
      message: 'This sends one turn, about $1.20.',
      level: 'cost',
    });
    expect(window.messages[0]?.detail).toContain('$1.20');
  });
});

describe('EditorPrompts.pick and pickMany', () => {
  const items = [
    { value: 'a', label: 'A', description: 'first', detail: 'more' },
    { value: 'b', label: 'B', picked: true },
    { value: 'c', label: 'C' },
  ];

  it('returns the value of the picked item, or undefined when dismissed', async () => {
    const { window, prompts } = create();
    window.pickAnswers = [[2], undefined];
    expect(await prompts.pick(items, { title: 'Choose', placeholder: 'type' })).toBe('c');
    expect(await prompts.pick(items, { title: 'Choose' })).toBeUndefined();
    expect(window.picks[0]).toMatchObject({
      title: 'Choose',
      placeholder: 'type',
      canPickMany: false,
    });
    expect(window.picks[0]?.entries[0]).toEqual({
      label: 'A',
      description: 'first',
      detail: 'more',
      index: 0,
    });
    expect(window.picks[0]?.entries[1]).toMatchObject({ picked: true });
  });

  it('returns the values of many picks, an empty array for none accepted and undefined when dismissed', async () => {
    const { window, prompts } = create();
    window.pickAnswers = [[0, 2], [], undefined];
    expect(await prompts.pickMany(items, { title: 'Choose' })).toEqual(['a', 'c']);
    expect(await prompts.pickMany(items, { title: 'Choose' })).toEqual([]);
    expect(await prompts.pickMany(items, { title: 'Choose' })).toBeUndefined();
    expect(window.picks[0]?.canPickMany).toBe(true);
  });

  it('ignores an index outside the items', async () => {
    const { window, prompts } = create();
    window.pickAnswers = [[9], [9, 1]];
    expect(await prompts.pick(items, { title: 't' })).toBeUndefined();
    expect(await prompts.pickMany(items, { title: 't' })).toEqual(['b']);
  });
});

describe('EditorPrompts.input', () => {
  it('passes the options and returns the text, or undefined when dismissed', async () => {
    const { window, prompts } = create();
    window.inputAnswers = ['secret', undefined];
    const validate = (text: string) => (text.length < 3 ? 'too short' : undefined);
    expect(
      await prompts.input({
        title: 'Token',
        prompt: 'p',
        placeholder: 'ph',
        value: 'v',
        password: true,
        validate,
      }),
    ).toBe('secret');
    expect(await prompts.input({ title: 'Plain' })).toBeUndefined();
    expect(window.inputs[0]).toMatchObject({
      title: 'Token',
      password: true,
      value: 'v',
      prompt: 'p',
      placeholder: 'ph',
    });
    expect(window.inputs[0]?.validate?.('ab')).toBe('too short');
    expect(window.inputs[1]?.password).toBe(false);
    expect(window.inputs[1]?.validate).toBeUndefined();
  });

  it('resolves an empty string as empty text, not as dismissed', async () => {
    const { window, prompts } = create();
    window.inputAnswers = [''];
    expect(await prompts.input({ title: 't' })).toBe('');
  });
});

describe('EditorPrompts.notify', () => {
  it('maps levels to severities, is not modal and logs every notification', async () => {
    const { window, prompts } = create();
    window.messageAnswers = [undefined, undefined, undefined];
    await prompts.notify({ level: 'info', message: 'i' });
    await prompts.notify({ level: 'warning', message: 'w', detail: 'more' });
    await prompts.notify({ level: 'error', message: 'e' });
    expect(window.messages.map((m) => [m.severity, m.modal, m.message])).toEqual([
      ['info', false, 'i'],
      ['warning', false, 'w. more'],
      ['error', false, 'e'],
    ]);
    expect(window.logs).toEqual([
      { level: 'info', message: 'i' },
      { level: 'warn', message: 'w. more' },
      { level: 'error', message: 'e' },
    ]);
  });

  it('resolves with the id of the clicked action, not its label', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['Open Acadus Settings'];
    const id = await prompts.notify({
      level: 'warning',
      message: 'degraded',
      actions: [
        { id: 'install', label: 'Install' },
        { id: 'settings', label: 'Open Acadus Settings' },
      ],
    });
    expect(id).toBe('settings');
    expect(window.messages[0]?.buttons.map((b) => b.title)).toEqual([
      'Install',
      'Open Acadus Settings',
    ]);
  });

  it('resolves undefined when nothing was clicked or the answer matches no action', async () => {
    const { window, prompts } = create();
    window.messageAnswers = [undefined, 'Surprise'];
    const options = { level: 'info' as const, message: 'm', actions: [{ id: 'a', label: 'A' }] };
    expect(await prompts.notify(options)).toBeUndefined();
    expect(await prompts.notify(options)).toBeUndefined();
  });
});

describe('EditorPrompts.approveDiff', () => {
  it('opens a diff of the two texts and approves on the approve button', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['Approve'];
    const approved = await prompts.approveDiff({
      title: 'Rewrite',
      original: 'old',
      proposed: 'new',
    });
    expect(approved).toBe(true);
    expect(window.diffs[0]?.original.text).toBe('old');
    expect(window.diffs[0]?.proposed.text).toBe('new');
    expect(window.messages[0]).toMatchObject({ modal: true });
    expect(window.messages[0]?.buttons).toEqual([
      { title: 'Approve' },
      { title: 'Reject', closes: true },
    ]);
  });

  it('rejects on the reject button and on dismissing, with custom labels', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['Skip', undefined];
    const options = {
      title: 'Rewrite',
      original: 'a',
      proposed: 'b',
      approveLabel: 'Apply',
      rejectLabel: 'Skip',
      originalLabel: 'Before',
      proposedLabel: 'After',
    };
    expect(await prompts.approveDiff(options)).toBe(false);
    expect(await prompts.approveDiff(options)).toBe(false);
    expect(window.diffs[0]?.original.label).toBe('Before');
    expect(window.diffs[0]?.proposed.label).toBe('After');
  });
});

describe('EditorPrompts.approveDiff with the review editor', () => {
  it('shows the change in the review editor, with no modal, and approves only an accepted change', async () => {
    const { window, prompts } = create();
    const requests: ReviewRequest[] = [];
    let accept = true;
    prompts.setReviewer((request) => {
      requests.push(request);
      const file = request.files[0]!;
      return Promise.resolve({
        files: [
          {
            path: file.path,
            content: accept ? file.incoming : file.current,
            hunks: [],
            accepted: accept,
          },
        ],
      });
    });
    const options = {
      title: 'Review rewrite in paper/main.tex',
      path: 'paper/main.tex',
      original: 'old',
      proposed: 'new',
    };
    expect(await prompts.approveDiff(options)).toBe(true);
    accept = false;
    expect(await prompts.approveDiff(options)).toBe(false);
    expect(requests[0]).toMatchObject({
      title: 'Review rewrite in paper/main.tex',
      files: [{ path: 'paper/main.tex', current: 'old\n', incoming: 'new\n' }],
      applyLabel: 'Approve',
      discardLabel: 'Reject',
    });
    expect(window.messages).toEqual([]);
    expect(window.diffs).toEqual([]);
  });

  it('rejects when the review editor is closed without a decision', async () => {
    const { prompts } = create();
    prompts.setReviewer(() => Promise.resolve(undefined));
    expect(await prompts.approveDiff({ title: 'T', original: 'a', proposed: 'b' })).toBe(false);
  });
});

describe('EditorPrompts.review (temporary implementation)', () => {
  const request = {
    title: 'Overleaf changes',
    summary: 'Two files differ.',
    files: [
      { path: 'a.tex', current: 'one\n', incoming: 'two\n' },
      { path: 'b.tex', current: null, incoming: 'new\n' },
      { path: 'c.tex', current: 'gone\n', incoming: null },
      { path: 'same.tex', current: 'x\n', incoming: 'x\n' },
    ],
  };

  it('opens a diff for each changed file and returns the offered contents on accept all', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['Accept All Changes'];
    const result = await prompts.review(request);
    expect(window.diffs.map((d) => d.title)).toEqual([
      'Overleaf changes: a.tex',
      'Overleaf changes: b.tex',
      'Overleaf changes: c.tex',
    ]);
    expect(result?.files).toEqual([
      { path: 'a.tex', content: 'two\n', hunks: [], accepted: true },
      { path: 'b.tex', content: 'new\n', hunks: [], accepted: true },
      { path: 'c.tex', content: null, hunks: [], accepted: true },
      { path: 'same.tex', content: 'x\n', hunks: [], accepted: false },
    ]);
    expect(window.messages[0]?.detail).toContain('Two files differ.');
    expect(window.messages[0]?.detail).toContain('3 files');
  });

  it('returns undefined when discarded or dismissed, and says when there is nothing to change', async () => {
    const { window, prompts } = create();
    window.messageAnswers = ['Discard', undefined, 'Apply'];
    expect(await prompts.review(request)).toBeUndefined();
    expect(await prompts.review(request)).toBeUndefined();
    const none = await prompts.review({
      title: 'T',
      files: [{ path: 'x', current: 'a', incoming: 'a' }],
      applyLabel: 'Apply',
    });
    expect(none?.files[0]?.accepted).toBe(false);
    expect(window.messages[2]?.detail).toContain('nothing to change');
  });
});

describe('EditorPrompts.withProgress', () => {
  it('shows a cancellable notification by default and passes the result through', async () => {
    const { window, prompts } = create();
    const result = await prompts.withProgress({ title: 'Working' }, (operation) => {
      operation.progress.report({ message: 'step', detail: 'one', increment: 25 });
      operation.progress.report({ increment: 5 });
      return Promise.resolve(operation.token.isCancellationRequested ? 'cancelled' : 'done');
    });
    expect(result).toBe('done');
    expect(window.progressRequests[0]).toEqual({
      title: 'Working',
      cancellable: true,
      location: 'notification',
    });
    expect(window.progressReports).toEqual([
      { message: 'step (one)', increment: 25 },
      { increment: 5 },
    ]);
  });

  it('passes the editor cancellation token to the work and honours the options', async () => {
    const { window, prompts } = create();
    let seen = false;
    await prompts.withProgress(
      { title: 'x', cancellable: false, location: 'window' },
      (operation) => {
        operation.token.onCancellationRequested(() => (seen = true));
        window.source.cancel();
        return Promise.resolve();
      },
    );
    expect(seen).toBe(true);
    expect(window.progressRequests[0]).toEqual({
      title: 'x',
      cancellable: false,
      location: 'window',
    });
  });

  it('lets a rejection of the work pass through', async () => {
    const { prompts } = create();
    await expect(
      prompts.withProgress({ title: 'x' }, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
  });
});

describe('EditorPrompts.notify with a command action', () => {
  function withCommands() {
    const window = new FakeWindow();
    const ran: string[] = [];
    const prompts = new EditorPrompts(window, (command) => {
      ran.push(command);
    });
    return { window, prompts, ran };
  }
  const settings = { id: 'command:acadus.openSettings', label: 'Open Acadus Settings' };

  it('runs the command of the clicked action and resolves with its id', async () => {
    const { window, prompts, ran } = withCommands();
    window.messageAnswers.push('Open Acadus Settings');
    const id = await prompts.notify({ level: 'warning', message: 'm', actions: [settings] });
    expect(id).toBe('command:acadus.openSettings');
    expect(ran).toEqual(['acadus.openSettings']);
    expect(window.messages[0]?.buttons.map((b) => b.title)).toEqual(['Open Acadus Settings']);
  });

  it("opens the settings for the degraded rewrite notice's own action from core", async () => {
    const { window, prompts, ran } = withCommands();
    window.messageAnswers.push(OPEN_SETTINGS_ACTION.label);
    await prompts.notify({ level: 'warning', message: 'm', actions: [OPEN_SETTINGS_ACTION] });
    expect(ran).toEqual(['acadus.openSettings']);
  });

  it('runs nothing when the notification is dismissed', async () => {
    const { prompts, ran } = withCommands();
    expect(
      await prompts.notify({ level: 'warning', message: 'm', actions: [settings] }),
    ).toBeUndefined();
    expect(ran).toEqual([]);
  });

  it('runs only Acadus commands, and only for command: ids', async () => {
    const { window, prompts, ran } = withCommands();
    for (const action of [
      { id: 'command:workbench.action.reloadWindow', label: 'Reload' },
      { id: 'open-settings', label: 'Open' },
      { id: 'command:acadus.x; rm', label: 'Bad' },
    ]) {
      window.messageAnswers.push(action.label);
      expect(await prompts.notify({ level: 'info', message: 'm', actions: [action] })).toBe(
        action.id,
      );
    }
    expect(ran).toEqual([]);
  });

  it('logs a failing command and still resolves with the id', async () => {
    const window = new FakeWindow();
    const prompts = new EditorPrompts(window, () => Promise.reject(new Error('gone')));
    window.messageAnswers.push('Open Acadus Settings');
    expect(await prompts.notify({ level: 'info', message: 'm', actions: [settings] })).toBe(
      settings.id,
    );
    expect(
      window.logs.some((l) => l.level === 'error' && l.message.includes('acadus.openSettings')),
    ).toBe(true);
  });

  it('without a command runner the click only resolves the id', async () => {
    const { window, prompts } = create();
    window.messageAnswers.push('Open Acadus Settings');
    expect(await prompts.notify({ level: 'info', message: 'm', actions: [settings] })).toBe(
      settings.id,
    );
  });
});
