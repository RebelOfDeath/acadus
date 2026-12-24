import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FormsApp } from '../../src/forms/FormsApp';
import { filterSkills } from '../../src/forms/SkillRegistryForm';
import { defaultProducerId, selectedArtifacts } from '../../src/forms/RegisterProducerForm';
import { splitExtraInputs } from '../../src/forms/DeclareArtifactForm';
import { validateStatement } from '../../src/forms/RecordResultForm';
import { confirmedDrafts } from '../../src/forms/FeedbackForm';
import { fakeHost, mount as mountView, type FakeHost, type Mounted } from '../helpers';
import type { FormInit, InitializePreview, SkillView } from '../../src/forms/types';

const TEMPLATES = [
  { id: 'plain', name: 'Plain (no venue template)', description: 'A plain article.', files: [] },
  {
    id: 'acm',
    name: 'ACM (acmart, sigconf)',
    description: 'The ACM template.',
    files: ['main.tex', 'acmart.cls'],
  },
];

describe('FormsApp', () => {
  let view: Mounted | undefined;
  let host: FakeHost;
  let answers: Record<string, (args: unknown) => unknown>;
  const answered = new Set<number>();

  const root = (): HTMLElement => (view as Mounted).root;

  /** The notifications the page sent, as `{ type: name, ...payload }`. */
  const posted = (): { type: string; [key: string]: unknown }[] =>
    host.sent.flatMap((m) =>
      m.type === 'notify' ? [{ type: m.name, ...((m.payload as object | undefined) ?? {}) }] : [],
    );

  const respond = async (): Promise<void> => {
    // Answer every request that has not been answered yet, then let the page react.
    for (const message of host.sent) {
      if (message.type !== 'request' || answered.has(message.id)) continue;
      answered.add(message.id);
      const handler = answers[message.method];
      const result = handler ? await handler(message.params) : undefined;
      await act(async () => {
        host.receive({ type: 'response', id: message.id, ok: true, result });
        await Promise.resolve();
      });
    }
  };

  const mount = async (init: FormInit): Promise<void> => {
    view = await mountView(<FormsApp />, host);
    await act(() => host.receive({ type: 'event', name: 'init', payload: init }));
  };

  const find = (selector: string, index = 0): HTMLElement => {
    const element = root().querySelectorAll<HTMLElement>(selector)[index];
    expect(element, selector).toBeTruthy();
    return element as HTMLElement;
  };

  const setText = async (selector: string, value: string, index = 0): Promise<void> => {
    const element = find(selector, index) as HTMLElement & { value: string };
    await act(() => {
      element.value = value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const setChecked = async (selector: string, checked: boolean, index = 0): Promise<void> => {
    const found = find(selector, index);
    const element = (
      found.tagName === 'VSCODE-CHECKBOX' ? found : found.querySelector('vscode-checkbox')
    ) as HTMLElement & { checked: boolean };
    // The library toggles on Space and dispatches its own `change`.
    if (element.checked === checked) return;
    await act(() => {
      element.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      );
    });
  };

  const choose = async (selector: string, value: string): Promise<void> => {
    const element = find(`${selector} vscode-single-select`);
    // The test DOM does not fire the slot events the control needs to learn its options, so the value is stubbed.
    await act(() => {
      Object.defineProperty(element, 'value', { configurable: true, writable: true, value });
      // The select dispatches `change` on itself; it does not bubble.
      element.dispatchEvent(new Event('change'));
    });
  };

  const button = (label: string): HTMLElement => {
    const found = [...root().querySelectorAll('vscode-button')].find(
      (b) => b.textContent === label,
    );
    expect(found, `button ${label}`).toBeTruthy();
    return found as HTMLElement;
  };
  const press = async (label: string): Promise<void> => {
    await act(() => button(label).click());
  };
  const last = (type: string): { type: string; [key: string]: unknown } | undefined =>
    [...posted()].reverse().find((m) => m.type === type);

  beforeEach(() => {
    document.body.replaceChildren();
    host = fakeHost();
    answers = {};
    answered.clear();
  });
  afterEach(() => {
    view?.unmount();
    view = undefined;
  });

  it('cancels with Escape', async () => {
    await mount({
      kind: 'declareArtifact',
      title: 'x',
      data: { scriptPath: 'a.py', candidate: { suggestedId: 'a', kind: 'value', path: 'r.json' } },
    });
    await act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(last('cancel')).toBeTruthy();
  });

  describe('Initialize', () => {
    const preview = (
      create: string[],
      extend: string[] = [],
      keep: string[] = [],
    ): InitializePreview => ({ create, extend, keep });
    const init: FormInit = {
      kind: 'initialize',
      title: 'Initialize Research Project',
      data: { templates: TEMPLATES, folderName: 'my paper' },
    };

    const settle = async (): Promise<void> => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });
      await respond();
    };

    it('starts with the plugin defaults and describes the chosen template', async () => {
      answers['preview'] = () => preview(['.acadus/manifest.yaml']);
      await mount(init);
      await settle();
      const submitted = (): unknown =>
        (last('submit') as unknown as { values: unknown } | undefined)?.values;
      await press('Initialize');
      expect(submitted()).toEqual({
        manuscriptRoot: 'paper',
        paperTemplate: 'plain',
        createExampleProducer: false,
        initGit: false,
        appendRequirements: true,
        gitignoreArtifacts: false,
        connectOverleaf: false,
      });
      expect(root().textContent).toContain('A plain article.');
      expect(root().textContent).toContain('my paper');
    });

    it('offers the manuscript of the folder first, and asks for nothing else', async () => {
      answers['preview'] = () => preview([]);
      await mount({
        ...init,
        data: { ...init.data, found: { root: '.', document: 'article.tex' } },
      });
      expect(root().querySelector('#paper-template')?.textContent).toContain(
        'Use article.tex, which is already here',
      );
      expect(root().querySelector('.template-card')).toBeNull();
      expect(root().querySelector('details')?.hasAttribute('open')).toBe(false);
      const submitted = (): unknown => (last('submit') as unknown as { values: unknown }).values;
      await press('Initialize');
      expect(submitted()).toMatchObject({ manuscriptRoot: '.', paperTemplate: 'plain' });
      // A template starts a new manuscript, in the usual folder.
      await choose('#paper-template', 'acm');
      await press('Initialize');
      expect(submitted()).toMatchObject({ manuscriptRoot: 'paper', paperTemplate: 'acm' });
    });

    it('shows the three preview groups with their marks', async () => {
      answers['preview'] = () =>
        preview(['.acadus/manifest.yaml', 'paper/main.tex'], ['CLAUDE.md'], ['scripts/']);
      await mount(init);
      await settle();
      const groups = [...root().querySelectorAll('.preview-group')].map(
        (g) => g.querySelector('h3')?.textContent,
      );
      expect(groups).toEqual([
        'Will create',
        'Will add a section to',
        'Already there, left as it is',
      ]);
      expect(
        [...root().querySelectorAll('.preview-group.create li')].map((li) => li.textContent),
      ).toEqual(['+.acadus/manifest.yaml', '+paper/main.tex']);
    });

    it('updates the preview and the template card when the template changes', async () => {
      const asked: unknown[] = [];
      answers['preview'] = (args) => {
        asked.push(args);
        return preview([
          (args as { paperTemplate: string }).paperTemplate === 'acm'
            ? 'paper/acmart.cls'
            : 'paper/main.tex',
        ]);
      };
      await mount(init);
      await settle();
      await choose('#paper-template', 'acm');
      await settle();
      expect(asked.at(-1)).toMatchObject({ paperTemplate: 'acm' });
      expect(root().querySelector('.preview-group.create li')?.textContent).toBe(
        '+paper/acmart.cls',
      );
      expect(root().querySelector('.template-card')?.textContent).toContain('acmart.cls');
    });

    it('updates the preview for a checkbox and for the manuscript root', async () => {
      const asked: { initGit: boolean; manuscriptRoot: string }[] = [];
      answers['preview'] = (args) => {
        asked.push(args as { initGit: boolean; manuscriptRoot: string });
        return preview([]);
      };
      await mount(init);
      await settle();
      await setChecked('#init-git', true);
      await settle();
      expect(asked.at(-1)?.initGit).toBe(true);
      await setText('#manuscript-root', 'manuscript');
      await settle();
      expect(asked.at(-1)?.manuscriptRoot).toBe('manuscript');
    });

    it('drops an answer that a newer request overtook', async () => {
      const delivered: string[] = [];
      answers['preview'] = (args) => {
        delivered.push((args as { manuscriptRoot: string }).manuscriptRoot);
        return preview([(args as { manuscriptRoot: string }).manuscriptRoot]);
      };
      await mount(init);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });
      const firstId = host.sent.find((m) => m.type === 'request')!.id;
      await setText('#manuscript-root', 'second');
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });
      // The answer to the first request arrives last.
      const second = host.sent.filter((m) => m.type === 'request')[1] as { id: number };
      await act(() =>
        host.receive({ type: 'response', id: second.id, ok: true, result: preview(['second']) }),
      );
      await act(() =>
        host.receive({ type: 'response', id: firstId, ok: true, result: preview(['stale']) }),
      );
      expect(root().querySelector('.preview-group.create li')?.textContent).toBe('+second');
    });

    it('shows "Preview unavailable" when the dry run fails', async () => {
      await mount(init);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });
      const request = host.sent.find((m) => m.type === 'request')!;
      await act(() =>
        host.receive({
          type: 'response',
          id: request.id,
          ok: false,
          error: { message: 'boom' },
        }),
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(root().querySelector('[data-testid=preview]')?.textContent).toContain(
        'Preview unavailable',
      );
    });

    it('submits the edited values and cancels without them', async () => {
      answers['preview'] = () => preview([]);
      await mount(init);
      await setChecked('#example-producer', true);
      await setChecked('#append-requirements', false);
      await setChecked('#connect-overleaf', true);
      await choose('#paper-template', 'acm');
      await setText('#manuscript-root', 'text/paper');
      await press('Initialize');
      expect((last('submit') as unknown as { values: unknown }).values).toEqual({
        manuscriptRoot: 'text/paper',
        paperTemplate: 'acm',
        createExampleProducer: true,
        initGit: false,
        appendRequirements: false,
        gitignoreArtifacts: false,
        connectOverleaf: true,
      });
      await press('Cancel');
      expect(last('cancel')).toBeTruthy();
    });

    it('shows the plugin comments next to the options', async () => {
      await mount(init);
      const text = root().textContent ?? '';
      expect(text).toContain('Committing produced artifacts preserves the provenance commit hash.');
      expect(text).toContain(
        "Keep the manuscript root in sync with an Overleaf project's git remote.",
      );
    });
  });

  describe('Register producer', () => {
    const init: FormInit = {
      kind: 'registerProducer',
      title: 'Register Script as Producer',
      data: {
        scriptPath: 'scripts/train.py',
        candidates: [
          { suggestedId: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
          { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
        ],
      },
    };

    it('lists the candidates checked, with the file name as producer id', async () => {
      await mount(init);
      expect(root().querySelectorAll('tbody tr')).toHaveLength(2);
      const ids = [...root().querySelectorAll('vscode-textfield')].map(
        (e) => e.getAttribute('value') ?? (e as unknown as { value: string }).value,
      );
      expect(ids).toContain('train');
      expect(ids).toContain('fig_loss');
      await press('Register Producer');
      expect(
        (last('submit') as unknown as { values: { producerId: string; artifacts: unknown[] } })
          .values,
      ).toMatchObject({
        producerId: 'train',
        artifacts: [
          {
            id: 'fig_loss',
            kind: 'figure',
            path: 'figures/loss.png',
            selector: null,
            format: null,
          },
          { id: 'm', kind: 'value', path: 'results/m.json', selector: null, format: null },
        ],
      });
    });

    it('leaves out unchecked rows and trims edited cells', async () => {
      await mount(init);
      await setChecked('tbody tr:nth-child(1) vscode-checkbox', false);
      await setText('vscode-textfield[aria-label="Selector of row 2"]', ' $.acc ');
      await setText('vscode-textfield[aria-label="Format of row 2"]', ' .2% ');
      await setText('vscode-textfield[aria-label="Artifact id of row 2"]', ' acc ');
      await press('Register Producer');
      expect(
        (last('submit') as unknown as { values: { artifacts: unknown[] } }).values.artifacts,
      ).toEqual([
        { id: 'acc', kind: 'value', path: 'results/m.json', selector: '$.acc', format: '.2%' },
      ]);
      expect(root().querySelector('.footer-note')?.textContent).toBe('1 of 2 selected');
    });

    it('submits no artifacts when every row is unchecked', async () => {
      await mount(init);
      await setChecked('tbody tr:nth-child(1) vscode-checkbox', false);
      await setChecked('tbody tr:nth-child(2) vscode-checkbox', false);
      await press('Register Producer');
      expect(
        (last('submit') as unknown as { values: { artifacts: unknown[] } }).values.artifacts,
      ).toEqual([]);
    });

    it('derives the producer id and the declared artifacts as the plugin does', () => {
      expect(defaultProducerId('scripts/train.py')).toBe('train');
      expect(defaultProducerId('train.py')).toBe('train');
      expect(defaultProducerId('scripts/run.sh')).toBe('run.sh');
      expect(
        selectedArtifacts([
          { selected: true, id: ' a ', kind: 'figure', path: ' p ', selector: '  ', format: '' },
          { selected: false, id: 'b', kind: 'value', path: 'q', selector: '', format: '' },
        ]),
      ).toEqual([{ id: 'a', kind: 'figure', path: 'p', selector: null, format: null }]);
    });
  });

  describe('Declare artifact', () => {
    it('shows the plugin fields and hints and submits trimmed values with the extra inputs', async () => {
      await mount({
        kind: 'declareArtifact',
        title: 'Declare Artifact',
        data: {
          scriptPath: 'scripts/train.py',
          candidate: { suggestedId: 'acc', kind: 'value', path: 'results/m.json' },
        },
      });
      const text = root().textContent ?? '';
      for (const hint of [
        'JSON path, e.g. $.accuracy. Leave blank for figure artifacts',
        'Python format spec, e.g. .2%. Leave blank for figures',
        'Comma-separated project-relative paths beyond the script itself',
      ]) {
        expect(text).toContain(hint);
      }
      await setText('#artifact-selector', ' $.acc ');
      await setText('#artifact-extra-inputs', 'data/a.csv, ,data/b.csv ');
      await choose('#artifact-kind', 'figure');
      await press('Declare Artifact');
      expect((last('submit') as unknown as { values: unknown }).values).toEqual({
        producerId: 'train',
        artifact: {
          id: 'acc',
          kind: 'figure',
          path: 'results/m.json',
          selector: '$.acc',
          format: null,
        },
        extraInputs: ['data/a.csv', 'data/b.csv'],
      });
    });

    it('splits extra inputs at commas, trimming and dropping blanks', () => {
      expect(splitExtraInputs('')).toEqual([]);
      expect(splitExtraInputs(' a , b,, ')).toEqual(['a', 'b']);
      expect(splitExtraInputs('with space/x y.csv')).toEqual(['with space/x y.csv']);
    });
  });

  describe('Explain freshness', () => {
    const data = {
      producerId: 'train',
      text: 'acc: Input changed\n\nInputs hash CHANGED (fingerprint version 2)\n  Recorded: sha256:aaaaaaaaaaaaa…\n  Current:  sha256:bbbbbbbbbbbbb…',
      inputs: [
        { path: 'scripts/train.py', hash: 'sha256:0123456789abc…' },
        { path: 'data/x.csv', hash: 'missing…' },
      ],
    };

    it('shows the text as it is and the input table', async () => {
      await mount({ kind: 'explainFreshness', title: 'x', data });
      expect(root().querySelector('[data-testid=freshness-text]')?.textContent).toBe(data.text);
      expect([...root().querySelectorAll('tbody tr')].map((r) => r.textContent)).toEqual([
        'scripts/train.pysha256:0123456789abc…',
        'data/x.csvmissing…',
      ]);
      expect(root().querySelector('h1')?.textContent).toBe("Freshness for 'train'");
    });

    it('refreshes by asking the host and replaces the content', async () => {
      answers['refresh'] = () => ({
        ...data,
        text: 'acc: fresh\n\nInputs hash: MATCH (fingerprint version 2)',
      });
      await mount({ kind: 'explainFreshness', title: 'x', data });
      await press('Refresh');
      await respond();
      expect(root().querySelector('[data-testid=freshness-text]')?.textContent).toContain('MATCH');
    });

    it('says when there are no inputs and closes', async () => {
      await mount({ kind: 'explainFreshness', title: 'x', data: { ...data, inputs: [] } });
      expect(root().textContent).toContain('This producer has no inputs.');
      await press('Close');
      expect(last('cancel')).toBeTruthy();
    });
  });

  describe('Record result', () => {
    const init: FormInit = {
      kind: 'recordResult',
      title: 't',
      data: {
        experimentId: 'exp-1',
        idea: 'idea-x-abcdef@2',
        finished: 3,
        planned: 4,
        outcomes: ['supports', 'contradicts', 'mixed', 'inconclusive'],
      },
    };

    it('says what is cited and tested', async () => {
      await mount(init);
      expect(root().querySelector('.form-subtitle')?.textContent).toBe(
        'Cites 3 finished of 4 planned runs; testing idea-x-abcdef@2.',
      );
      await mount({ ...init, data: { ...init.data, idea: '' } });
      expect(root().querySelector('.form-subtitle')?.textContent).toContain(
        'the idea version in the experiment file (none is declared)',
      );
    });

    it('requires a statement and shows the plugin message', async () => {
      await mount(init);
      await press('Record result');
      expect(last('submit')).toBeUndefined();
      expect(root().querySelector('[role=alert]')?.textContent).toBe(
        'Write what the experiment showed.',
      );
      await setText('#statement', '  It held on all seeds.  ');
      await choose('#outcome', 'mixed');
      await setText('#tests', ' idea-x-abcdef@2 ');
      await press('Record result');
      expect((last('submit') as unknown as { values: unknown }).values).toEqual({
        outcome: 'mixed',
        statement: 'It held on all seeds.',
        tests: 'idea-x-abcdef@2',
      });
    });

    it('treats a statement of spaces as blank', () => {
      expect(validateStatement('   \n')).toBe('Write what the experiment showed.');
      expect(validateStatement('ok')).toBeUndefined();
    });
  });

  describe('Feedback', () => {
    const init: FormInit = {
      kind: 'feedback',
      title: 't',
      data: {
        drafts: [
          {
            kind: 'edit',
            ideaId: 'idea-a-abcdef',
            type: 'idea',
            label: '',
            statement: 'New statement.',
            rationale: 'Because.',
          },
          {
            kind: 'suggest',
            ideaId: 'idea-a-abcdef',
            type: 'question',
            label: 'Why?',
            statement: 'Does it scale?',
            rationale: 'Open.',
          },
        ],
      },
    };

    it('names the drafts as the plugin does and files both by default', async () => {
      await mount(init);
      const labels = [...root().querySelectorAll('vscode-checkbox')].map(
        (c) => (c as HTMLElement & { label: string }).label,
      );
      expect(labels).toEqual(['Edit of idea-a-abcdef (statement)', 'Suggest a question']);
      expect(root().textContent).toContain('New statement');
      await press('File selected');
      expect(
        (
          last('submit') as unknown as { values: { drafts: { index: number }[] } }
        ).values.drafts.map((d) => d.index),
      ).toEqual([0, 1]);
    });

    it('files only the edited draft when the other is unchecked', async () => {
      await mount(init);
      await setChecked('#use-1', false);
      await setText('#statement-0', ' Edited statement. ');
      await press('File selected');
      expect((last('submit') as unknown as { values: unknown }).values).toEqual({
        drafts: [{ index: 0, label: '', statement: 'Edited statement.', rationale: 'Because.' }],
      });
    });

    it('leaves out a checked draft whose statement was emptied', () => {
      expect(
        confirmedDrafts([
          { use: true, label: '', statement: '   ', rationale: '' },
          { use: true, label: ' t ', statement: ' s ', rationale: ' w ' },
        ]),
      ).toEqual([{ index: 1, label: 't', statement: 's', rationale: 'w' }]);
    });
  });

  describe('Skill registry', () => {
    const skill = (over: Partial<SkillView> = {}): SkillView => ({
      id: 'latex-advice',
      displayName: 'LaTeX Writing Advice',
      summary: 'Checklist covering LaTeX source hygiene.',
      sourceName: 'Diomidis Spinellis -- latex-advice',
      sourceUrl: 'https://github.com/dspinellis/latex-advice',
      license: 'CC BY-SA 4.0',
      installed: false,
      ...over,
    });
    const init = (skills: SkillView[] | undefined): FormInit => ({
      kind: 'skillRegistry',
      title: 't',
      data: { skills },
    });

    it('shows the first entry selected with its attribution and the install button', async () => {
      await mount(init([skill()]));
      expect(root().querySelector('.skill-item.selected')?.textContent).toContain(
        'LaTeX Writing Advice',
      );
      expect(root().querySelector('.attribution')?.textContent).toBe(
        'Adapted with attribution from Diomidis Spinellis -- latex-advice, licensed under CC BY-SA 4.0.',
      );
      expect(root().querySelector('.status-line')?.textContent).toBe(
        'Not installed in this project yet.',
      );
      expect(button('Add to Project')).toBeTruthy();
    });

    it('installs through the host and shows the entry as installed', async () => {
      answers['installSkill'] = () => [skill({ installed: true })];
      await mount(init([skill()]));
      await press('Add to Project');
      await respond();
      expect(host.lastRequest('installSkill')?.params).toEqual({ id: 'latex-advice' });
      expect(root().querySelector('.skill-item')?.textContent).toContain('installed');
      expect(root().querySelector('.status-line')?.textContent).toBe(
        'Installed at .claude/skills/latex-advice/SKILL.md.',
      );
      expect(button('Remove from Project')).toBeTruthy();
    });

    it('removes an installed skill', async () => {
      answers['uninstallSkill'] = () => [skill()];
      await mount(init([skill({ installed: true })]));
      await press('Remove from Project');
      await respond();
      expect(root().querySelector('.skill-item')?.textContent).not.toContain('installed');
    });

    it('filters by name and summary, and disables both buttons when nothing matches', async () => {
      await mount(init([skill()]));
      await setText('.registry-list vscode-textfield', 'zzz');
      expect(root().querySelectorAll('.skill-item')).toHaveLength(0);
      const disabled = [...root().querySelectorAll('.detail-actions vscode-button')].map(
        (b) =>
          b.hasAttribute('disabled') || (b as unknown as { disabled?: boolean }).disabled === true,
      );
      expect(disabled).toEqual([true, true]);
      await setText('.registry-list vscode-textfield', 'HYGIENE');
      expect(root().querySelectorAll('.skill-item')).toHaveLength(1);
    });

    it('says so when there is no project, and for an own skill has no source link', async () => {
      await mount(init(undefined));
      expect(root().textContent).toContain('Open a project to browse the Skill Registry.');
      view?.unmount();
      host = fakeHost();
      await mount(init([skill({ sourceUrl: null, sourceName: null, license: null })]));
      expect(root().querySelector('.attribution')?.textContent).toBe(
        'Authored by the Acadus team.',
      );
    });

    it('reads the install state again when the host reports the panel visible', async () => {
      answers['listSkills'] = () => [skill({ installed: true })];
      await mount(init([skill()]));
      await act(() => host.receive({ type: 'event', name: 'refresh' }));
      await respond();
      expect(root().querySelector('.skill-item')?.textContent).toContain('installed');
    });

    it('keeps the selection across reloads', async () => {
      const two = [skill(), skill({ id: 'other', displayName: 'Other Skill' })];
      answers['listSkills'] = () => two;
      await mount(init(two));
      await act(() => (root().querySelectorAll('.skill-item')[1] as HTMLElement).click());
      await act(() => host.receive({ type: 'event', name: 'refresh' }));
      await respond();
      expect(root().querySelector('.skill-item.selected')?.textContent).toContain('Other Skill');
    });

    it('filters skills ignoring case', () => {
      expect(filterSkills([skill()], 'latex')).toHaveLength(1);
      expect(filterSkills([skill()], '  ')).toHaveLength(1);
      expect(filterSkills([skill()], 'nothing')).toHaveLength(0);
    });
  });
});
