import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FakeProcessRunner } from '@acadus/core/testing';
import { useTempProjects } from '@acadus/core/testing/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeUri, fakeVscode } from '../fakeVscode';

vi.mock('vscode', async () => (await import('../fakeVscode')).fakeVscode.module);

const { DECK, openSlides } = await import('../../slides/support');

const temp = useTempProjects();
const open = (options: Parameters<typeof openSlides>[1] = {}) =>
  openSlides(temp, { process: new FakeProcessRunner(), ...options });

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const MANIFEST = { '.acadus/manifest.yaml': 'version: 1\nproducers: []\n' };
const values = (n: string) => `\\expandafter\\def\\csname acadus@acc\\endcsname{${n}}\n`;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => fakeVscode.reset());

describe('the document', () => {
  it('goes to the page with its settings, its values and the slide shown last', async () => {
    const s = await open({ files: { 'acadus-values.tex': values('91.2'), ...MANIFEST } });
    expect(await s.ready()).toMatchObject({
      source: DECK,
      title: 'talk.tex',
      preamble: '',
      editable: true,
      settings: { snap: true, grid: false, notes: true },
      values: [{ id: 'acc', value: '91.2', stale: false }],
      slide: 1,
    });
  });

  it('gets several changes as one undo step', async () => {
    const s = await open();
    await s.ready();
    const answer = await s.change([
      ['Two', 'Zwei\r\nDrei'],
      ['One', 'Eins'],
    ]);
    expect(answer).toMatchObject({ ok: true });
    expect(s.document.getText()).toBe(DECK.replace('One', 'Eins').replace('Two', 'Zwei\nDrei'));
    expect(s.document.history).toEqual([DECK]);
    expect(s.last('document')).toMatchObject({ source: s.document.getText() });
  });

  it('keeps CRLF while the page sees plain line ends', async () => {
    const s = await open({ files: { 'talk.tex': DECK.replaceAll('\n', '\r\n') } });
    expect((await s.ready())['source']).toBe(DECK);
    expect(await s.change([['Two', 'Two\n  More']])).toMatchObject({ ok: true });
    expect(s.document.getText()).toBe(DECK.replace('Two', 'Two\n  More').replaceAll('\n', '\r\n'));
  });

  it('refuses changes to an older version, and says what is there now', async () => {
    const s = await open();
    const { version } = await s.ready();
    s.document.set(DECK.replace('One', 'Typed'));
    const answer = await s.change([['Two', 'Lost']], version as number);
    expect(answer).toMatchObject({ ok: false, stale: true });
    expect(s.document.getText()).toContain('Typed');
    expect(s.document.getText()).not.toContain('Lost');
    expect(s.last('document')['source']).toContain('Typed');
  });

  it('refuses changes that overlap, lie outside or are not ranges', async () => {
    const s = await open();
    const { version } = await s.ready();
    const send = async (...ranges: unknown[]) =>
      (
        await s.page.request('applyChanges', {
          baseVersion: version,
          changes: ranges.map((range) => ({ range, text: 'x' })),
        })
      )['result'];
    expect(await send({ from: 0, to: 5 }, { from: 4, to: 6 })).toMatchObject({ ok: false });
    expect(await send({ from: 0, to: 1e6 })).toMatchObject({ ok: false, stale: true });
    for (const bad of [{ from: -1, to: 2 }, { from: 3, to: 2 }, { from: 0.5, to: 2 }, null])
      expect(await send(bad)).toMatchObject({ ok: false, stale: false });
    expect(s.document.getText()).toBe(DECK);
  });

  it('waits for the editor to read what an agent just wrote, and keeps it', async () => {
    const s = await open();
    await s.ready();
    const agent = DECK.replace('One', 'From the agent');
    await s.write(agent);
    const change = s.change([['Two', 'From the page']]);
    setTimeout(() => s.document.set(agent, false), 50);
    expect(await change).toMatchObject({ ok: false, stale: true });
    expect(s.document.getText()).toBe(agent);
    expect(await s.change([['Two', 'From the page']])).toMatchObject({ ok: true });
    expect(s.document.getText()).toContain('From the agent');
  });

  it('keeps unsaved changes without waiting for the file', async () => {
    const s = await open();
    await s.ready();
    s.document.set(DECK.replace('One', 'Unsaved'));
    await s.write('something else');
    expect(await s.change([['Two', 'Page']])).toMatchObject({ ok: true });
    expect(s.document.getText()).toContain('Unsaved');
  });

  it('is not changed when the file is read only', async () => {
    const s = await open();
    await chmod(s.document.uri.fsPath, 0o444);
    expect((await s.ready())['editable']).toBe(false);
    expect(await s.change([['Two', 'x']])).toMatchObject({ ok: false, stale: false });
    const template = await s.page.request('applyTemplate', { id: 'plain' });
    expect(template['result']).toMatchObject({ ok: false });
    expect(s.document.getText()).toBe(DECK);
  });

  it('is shared by two editors', async () => {
    const s = await open();
    await s.ready();
    const other = s.open('custom');
    await other.ready();
    await s.change([['Two', 'Both']]);
    expect(other.last('document')['source']).toContain('Both');
    expect(await other.change([['One', 'Other']])).toMatchObject({ ok: true });
    expect(s.last('document')['source']).toContain('Other');
    other.session.dispose();
    s.document.set(DECK);
    expect(other.last('document')['source']).toContain('Other');
    expect(s.last('document')['source']).toBe(DECK);
  });

  it('is followed when its folder gets another name', async () => {
    const s = await open({ file: 'talks/talk.tex' });
    await s.ready();
    const from = s.project.resolve('talks');
    const to = s.project.resolve('2026');
    await mkdir(to);
    await writeFile(path.join(to, 'talk.tex'), DECK);
    fakeVscode.events.renamed.fire({
      files: [{ oldUri: FakeUri.file(from), newUri: FakeUri.file(to) }],
    });
    await s.wait('open', 2);
    expect(s.session.uri.fsPath).toBe(path.join(to, 'talk.tex'));
    const state = s.page.posted.find((m) => m['type'] === 'acadus-panel-state');
    expect(state).toMatchObject({ state: { uri: `file://${to}/talk.tex`, slide: 1 } });
  });
});

describe('undo and redo', () => {
  it('run where VS Code expects them', async () => {
    const s = await open();
    await s.ready();
    s.page.notify('undo');
    await vi.waitFor(() => expect(fakeVscode.commands).toEqual([['undo']]));
    expect(fakeVscode.shown[0]?.document).toBe(s.document);
    s.open('custom').page.notify('redo');
    await vi.waitFor(() => expect(fakeVscode.commands).toEqual([['undo'], ['redo']]));
    expect(fakeVscode.shown).toHaveLength(1);
  });
});

describe('a part of a deck', () => {
  it('has the preamble of the file that inputs it, also when that changes', async () => {
    const main = (theme: string) =>
      `\\documentclass{beamer}\n\\usetheme{${theme}}\n\\begin{document}\n\\input{part}\n\\end{document}\n`;
    const s = await open({
      file: 'part.tex',
      files: { 'part.tex': '\\begin{frame}{P}\nx\n\\end{frame}\n', 'main.tex': main('Madrid') },
    });
    expect((await s.ready())['preamble']).toContain('Madrid');
    const file = s.project.resolve('main.tex');
    await writeFile(file, main('Berlin'));
    fakeVscode.events.file.fire(FakeUri.file(file));
    expect((await s.wait('document'))['preamble']).toContain('Berlin');
  });
});

describe('files of the project', () => {
  it('ask for another compile when the deck uses them', async () => {
    const s = await open();
    await s.ready();
    const fire = (name: string) =>
      fakeVscode.events.file.fire(FakeUri.file(s.project.resolve(name)));
    fire('talk.pdf');
    fire('.cache/a.png');
    await pause(450);
    expect(s.page.events('filesChanged')).toHaveLength(0);
    fire('logo.png');
    fire('mine.sty');
    await s.wait('filesChanged');
    await pause(400);
    expect(s.page.events('filesChanged')).toHaveLength(1);
  });

  it('send the values again when they differ', async () => {
    const s = await open({ files: { 'acadus-values.tex': values('1'), ...MANIFEST } });
    await s.ready();
    const file = s.project.resolve('acadus-values.tex');
    fakeVscode.events.file.fire(FakeUri.file(file));
    await pause(450);
    expect(s.page.events('values')).toHaveLength(0);
    await writeFile(file, values('2'));
    fakeVscode.events.file.fire(FakeUri.file(file));
    expect(await s.wait('values')).toEqual({ values: [{ id: 'acc', value: '2', stale: false }] });
  });
});

describe('TeX', () => {
  it('does not run in an untrusted workspace, and is asked again once it is trusted', async () => {
    const runner = new FakeProcessRunner();
    const s = await open({ process: runner });
    await s.ready();
    fakeVscode.module.workspace.isTrusted = false;
    const params = { source: { preamble: 'p', body: 'b' }, scope: 'slide' };
    const answer = await s.page.request('compile', params);
    expect(answer['result']).toMatchObject({ ok: false, kind: 'failed' });
    fakeVscode.module.workspace.isTrusted = true;
    fakeVscode.events.trusted.fire();
    await s.wait('filesChanged');
  });

  it('refuses a request that is not one', async () => {
    const s = await open();
    await s.ready();
    expect(await s.page.request('compile', { scope: 'deck' })).toMatchObject({ ok: false });
  });
});

describe('what the page asks for', () => {
  it('saves an export where the person says, never over the deck', async () => {
    const s = await open();
    await s.ready();
    const file = {
      suggestedName: '../../Talk',
      extension: 'pptx',
      dataBase64: Buffer.from('PK data').toString('base64'),
    };
    expect((await s.page.request('saveFile', file))['result']).toBe(false);
    expect(s.calls).toContainEqual(['save', s.project.resolve('Talk.pptx')]);
    s.answers.save = s.document.uri.fsPath;
    expect(await s.page.request('saveFile', file)).toMatchObject({ ok: false });
    expect(await s.read()).toBe(DECK);
    s.answers.save = s.project.resolve('out/Talk.pptx');
    expect((await s.page.request('saveFile', file))['result']).toBe(true);
    expect(await readFile(s.project.resolve('out/Talk.pptx'), 'utf8')).toBe('PK data');
  });

  it('presents, opens the diagram editor, and keeps the settings and the slide', async () => {
    const s = await open();
    await s.ready();
    expect((await s.page.request('present', { html: '<p>' }))['result']).toBe(true);
    expect(await s.page.request('present', { html: 3 })).toMatchObject({ ok: false });
    s.page.notify('editDiagram', { figureIndex: 2 });
    s.page.notify('editDiagram', { figureIndex: 'x' });
    s.page.notify('selection', { slide: 0, ranges: [] });
    s.page.notify('selection', { slide: -4, ranges: [] });
    s.page.notify('setSettings', { grid: true });
    s.page.notify('textFocus', { field: true });
    const deck = s.document.uri.fsPath;
    expect(s.calls).toEqual([
      ['present', deck, '<p>'],
      ['diagram', deck, 2],
      ['slide', `file://${deck}`, 0],
      ['settings', { grid: true }],
      ['typing', true],
    ]);
    expect(s.session.slideIndex).toBe(0);
  });

  it('shows a dialog that a command asked for before the page was ready', async () => {
    const s = await open();
    s.session.showDialog('export');
    expect(s.page.events('showDialog')).toHaveLength(0);
    await s.ready();
    expect(s.last('showDialog')).toEqual({ dialog: 'export' });
    s.session.showDialog('present');
    expect(s.last('showDialog')).toEqual({ dialog: 'present' });
  });

  it('reads an image of the deck, and nothing outside the project', async () => {
    const s = await open();
    await s.ready();
    await writeFile(s.project.resolve('dot.png'), Buffer.from(PNG, 'base64'));
    expect((await s.page.request('readImage', { name: 'dot' }))['result']).toEqual({
      dataBase64: PNG,
      type: 'png',
    });
    for (const name of ['/etc/hosts', '../../x', 4])
      expect((await s.page.request('readImage', { name }))['result']).toBeNull();
  });

  it('adds an image with a size in cm, and says why another file is not one', async () => {
    const s = await open();
    await s.ready();
    const add = async (name: string, dataBase64: string) =>
      (await s.page.request('importImage', { name, mimeType: '', dataBase64 }))['result'];
    const added = (await add('../dot.png', PNG)) as {
      ok: boolean;
      image: { path: string; widthCm: number };
    };
    expect(added.ok).toBe(true);
    expect(added.image.path).not.toContain('..');
    expect(added.image.widthCm).toBeGreaterThan(0);
    const refused = (await add('x.exe', 'AAAA')) as { ok: boolean; reason: string };
    expect(refused.ok).toBe(false);
    expect(refused.reason).not.toBe('');
  });

  it('lists templates with what they lack, and applies one as one step', async () => {
    const s = await open();
    await s.ready();
    const list = (await s.page.request('listTemplates'))['result'] as {
      id: string;
      missing: unknown[];
    }[];
    expect(list.length).toBeGreaterThan(2);
    expect(list.flatMap((t) => t.missing).every((m) => typeof m === 'string')).toBe(true);
    const { id } = list[1]!;
    expect((await s.page.request('applyTemplate', { id }))['result']).toMatchObject({ ok: true });
    expect(s.document.history).toHaveLength(1);
    expect(s.document.getText()).toContain('\\begin{frame}{Second}');
    expect((await s.page.request('applyTemplate', { id: '../x' }))['result']).toMatchObject({
      ok: false,
      stale: false,
    });
  });

  it('saves the deck as a template of the project', async () => {
    const s = await open();
    await s.ready();
    expect((await s.page.request('saveTemplate'))['result']).toBeNull();
    expect((await s.page.request('addTemplate'))['result']).toBeNull();
    s.answers.template = { name: 'Lab', inProject: true };
    expect((await s.page.request('saveTemplate'))['result']).toMatchObject({
      name: 'Lab',
      origin: 'project',
    });
  });
});

describe('icons', () => {
  it('are searched online only once the person turned that on', async () => {
    const asked: string[] = [];
    const s = await open({
      iconHttp: (url) => {
        asked.push(url);
        return Promise.resolve(
          url.includes('/search?')
            ? '{"icons":["lucide:mail"]}'
            : '{"icons":{"mail":{"body":"<path d=\'M0 0h1\'/>"}},"width":24,"height":24}',
        );
      },
    });
    await s.ready();
    const ask = async (method: string, params: unknown) =>
      (await s.page.request(method, params))['result'];
    expect(await ask('iconStatus', {})).toMatchObject({ online: false });
    expect(await ask('searchIcons', { query: 'mail' })).toEqual({ icons: [] });
    expect(asked).toEqual([]);
    expect(await ask('setOnlineIcons', { online: true })).toMatchObject({ online: true });
    expect(await ask('searchIcons', { query: 'mail' })).toMatchObject({
      icons: [{ id: 'lucide:mail', license: 'ISC', shape: { width: 24 } }],
    });
  });
});
