// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as commands from '../../src/slides/commands';
import * as engine from '../../src/slides/engine';
import { exportPowerPoint } from '../../src/slides/jobs';
import { Store } from '../../src/slides/store';
import type { FoundIcon } from '../../src/tikz/protocol';
import { ICONS } from '../tikz/fakeIcons';

let store: Store;
let version: number;
let labels: string[];
let asked: { scope: string; lane?: string }[];
let sent: { name: string; payload: unknown }[];

const HEAD = '\\documentclass{beamer}\n\\usepackage{booktabs}\n\\begin{document}\n';
const frame = (body: string, title = 'T') => `\\begin{frame}{${title}}\n${body}\n\\end{frame}\n`;

/** A store with a host that applies every change and has no TeX. */
function open(body: string): void {
  let source = `${HEAD}${body}\\end{document}\n`;
  version = 1;
  labels = [];
  sent = [];
  asked = [];
  let listener: (data: unknown) => void = () => undefined;
  store = new Store(
    {
      onMessage: (next) => {
        listener = next;
        return () => undefined;
      },
      postMessage: (raw) => {
        const message = raw as unknown as {
          type: string;
          id: number;
          method: string;
          name: string;
          payload: unknown;
          params: { changes: engine.TextChange[]; label: string; scope: string; lane?: string };
        };
        if (message.type === 'notify') {
          sent.push({ name: message.name, payload: message.payload });
          return;
        }
        let result: unknown = { ok: false, kind: 'no-tex', problems: [] };
        if (message.method === 'compile') asked.push(message.params);
        if (message.method === 'applyChanges') {
          for (const { range, text } of [...message.params.changes].sort(
            (a, b) => b.range.from - a.range.from,
          ))
            source = source.slice(0, range.from) + text + source.slice(range.to);
          labels.push(message.params.label);
          result = { ok: true, version: ++version };
        }
        queueMicrotask(() => listener({ type: 'response', id: message.id, ok: true, result }));
      },
    },
    { engine },
  );
  listener({
    type: 'event',
    name: 'open',
    payload: {
      source,
      version,
      title: 'talk.tex',
      preamble: '',
      editable: true,
      settings: { snap: true, grid: false, notes: false },
      values: [],
      slide: 0,
    },
  });
}

const done = async () => {
  await new Promise((resolve) => setTimeout(resolve));
  while (store.busy) await new Promise((resolve) => setTimeout(resolve));
};
const body = () => store.source.slice(HEAD.length, store.source.indexOf('\\end{document}'));
const titles = () => store.deck!.slides.map((slide) => slide.title?.text);

afterEach(() => store.dispose());

describe('slides', () => {
  const deck = ['A', 'B', 'C', 'D'].map((title) => frame('x', title)).join('');

  it('moves several slides together and keeps them selected', async () => {
    open(deck);
    store.setSlide(2, [0, 2]);
    commands.moveSlides(store, 4);
    await done();
    expect(titles()).toEqual(['B', 'D', 'A', 'C']);
    expect(store.state.slides).toEqual([2, 3]);
    expect(store.state.slide).toBe(3);
    expect(labels).toEqual(['Move slides']);
  });

  it('does not change the document when a slide is dropped where it was', async () => {
    open(deck);
    store.setSlide(1);
    commands.moveSlides(store, 1);
    commands.moveSlides(store, 2);
    await done();
    expect(labels).toEqual([]);
  });

  it('shows the copy after duplicating and the next slide after deleting', async () => {
    open(deck);
    store.setSlide(1);
    commands.duplicateSlides(store);
    await done();
    expect(titles()).toEqual(['A', 'B', 'B', 'C', 'D']);
    expect(store.state.slide).toBe(2);
    commands.deleteSlides(store);
    await done();
    expect(titles()).toEqual(['A', 'B', 'C', 'D']);
    expect(store.state.slide).toBe(2);
  });

  it('starts an empty deck with a title slide', async () => {
    open('');
    commands.newSlide(store);
    await done();
    expect(store.deck!.slides).toHaveLength(1);
  });

  it('moves a section with its slides and keeps the same slides selected', async () => {
    const section = (title: string, ...slides: string[]) =>
      `\\section{${title}}\n${slides.map((slide) => frame('x', slide)).join('')}`;
    const start =
      frame('x', 'Title') + section('One', 'A', 'B') + section('Two', 'C') + section('Three', 'D');
    open(start);
    store.setSlide(2, [2, 3]);
    void commands.moveSection(store, 0, 2);
    await done();
    expect(titles()).toEqual(['Title', 'C', 'D', 'A', 'B']);
    expect(store.deck!.sections.map((s) => s.title)).toEqual(['Two', 'Three', 'One']);
    expect(store.state.slide).toBe(4);
    expect([...store.state.slides].sort()).toEqual([1, 4]);
    expect(labels).toEqual(['Move section']);

    void commands.moveSection(store, 2, 0);
    await done();
    expect(body()).toBe(start);
    // There is no place before the first section or after the last one.
    void commands.moveSection(store, 0, -1);
    void commands.moveSection(store, 2, 3);
    await done();
    expect(labels).toHaveLength(2);
  });

  it('moves a section two places when it is told twice at once', async () => {
    const deck = ['A', 'B', 'C'].map((t) => `\\section{${t}}\n${frame('x', t)}`).join('');
    open(deck);
    commands.shiftSection(store, 1);
    commands.shiftSection(store, 1);
    await done();
    expect(titles()).toEqual(['B', 'C', 'A']);
    commands.shiftSection(store, 1);
    commands.shiftSlides(store, -1);
    commands.shiftSlides(store, -1);
    await done();
    expect(titles()).toEqual(['A', 'B', 'C']);
  });

  it('knows the section of a slide and the slides of a section', () => {
    open(`${frame('x', 'T')}\\section{A}\n\\section{B}\n${frame('x', 'U')}${frame('x', 'V')}`);
    const { deck } = store;
    expect([0, 1, 2].map((slide) => commands.sectionAt(deck!.sections, slide))).toEqual([-1, 1, 1]);
    expect([0, 1].map((section) => commands.slidesOf(deck!, section))).toEqual([[], [1, 2]]);
  });

  it('renames and removes a section without touching its slides', async () => {
    open(`${frame('x', 'A')}\\section{Results}\n${frame('x', 'B')}`);
    commands.editSection(store, 0);
    const dialog = store.state.dialog as { save: (t: string) => void; remove: () => void };
    dialog.save('Results & more');
    await done();
    expect(body()).toContain('\\section{Results \\& more}\n');
    commands.editSection(store, 0);
    (store.state.dialog as typeof dialog).remove();
    await done();
    expect(body()).toBe(`${frame('x', 'A')}${frame('x', 'B')}`);
  });

  it('writes typed titles as text and leaves LaTeX as it is', async () => {
    open(frame('x'));
    commands.setTitle(store, 'title', '50% of R&D');
    await done();
    expect(titles()).toEqual(['50\\% of R\\&D']);
    commands.setTitle(store, 'title', '\\emph{Why} $a_b$');
    await done();
    expect(titles()).toEqual(['\\emph{Why} $a_b$']);
  });
});

describe('animation', () => {
  it('shows items one by one also when they had steps of their own', async () => {
    open(frame('\\begin{itemize}\n  \\item<1-> a\n  \\item<3-> b\n\\end{itemize}'));
    commands.setOneByOne(store, '0/0', true);
    await done();
    expect(body()).toBe(frame('\\begin{itemize}[<+->]\n  \\item a\n  \\item b\n\\end{itemize}'));
    expect(commands.isOneByOne(store.source, store.element('0/0')!)).toBe(true);
    expect(store.slide!.stepCount).toBe(2);
    commands.setOneByOne(store, '0/0', false);
    await done();
    expect(commands.isOneByOne(store.source, store.element('0/0')!)).toBe(false);
  });
});

describe('one by one', () => {
  const list = (...items: string[]) =>
    frame(`\\begin{itemize}\n${items.map((item) => `  \\item${item}`).join('\n')}\n\\end{itemize}`);
  const is = () => commands.isOneByOne(store.source, store.element('0/0')!);

  it('is told from the steps of the items, not from how they are written', () => {
    for (const items of [
      ['<1-> a', '<2-> b', '<3-> c'],
      [' a', '<2-> b', '<3-> c'],
      ['<2-> a', '<3-> b'],
      ['<+-> a', '<+-> b'],
    ]) {
      open(list(...items));
      expect(is(), items.join()).toBe(true);
    }
    for (const items of [
      [' a', ' b'],
      ['<1-> a', '<3-> b'],
      ['<1> a', '<2> b'],
      ['<2-> a', '<1-> b'],
    ]) {
      open(list(...items));
      expect(is(), items.join()).toBe(false);
    }
  });

  it('is taken away from steps that are written on each item', async () => {
    open(list('<1-> a', '<2-> b', '<3-> c'));
    commands.setOneByOne(store, '0/0', false);
    await done();
    expect(body()).toBe(list(' a', ' b', ' c'));
    expect(is()).toBe(false);
  });
});

describe('tables', () => {
  const table = (columns: string, rows: string) =>
    frame(`\\begin{tabular}{${columns}}\n${rows}\n\\end{tabular}`);
  const change = async (what: commands.TableChange, part?: number) => {
    if (part !== undefined) commands.editedCell.set(store, { id: '0/0', part });
    commands.changeTable(store, '0/0', what);
    await done();
  };

  it('adds and removes a row where the last cell was edited', async () => {
    open(table('ll', '  \\toprule\n  a & b \\\\\n  \\midrule\n  c & d \\\\\n  \\bottomrule'));
    await change('add-row', 1);
    // Below the header rule: a person who adds a row under a header wants data, not a second line of the header.
    expect(body()).toBe(
      table('ll', '  \\toprule\n  a & b \\\\\n  \\midrule\n  & \\\\\n  c & d \\\\\n  \\bottomrule'),
    );
    await change('remove-row', 2);
    expect(body()).toBe(
      table('ll', '  \\toprule\n  a & b \\\\\n  \\midrule\n  c & d \\\\\n  \\bottomrule'),
    );
  });

  it('ends the last row before it adds one after it', async () => {
    open(table('ll', '  a & b \\\\\n  c & d'));
    await change('add-row', 3);
    expect(store.source).toContain('  c & d \\\\\n  & \\\\\n');
  });

  it('adds and removes a column with its place in the specification', async () => {
    open(table('@{}l|p{3cm}r@{}', '  a & b & c \\\\\n  d & e & f \\\\'));
    await change('add-column', 1);
    expect(store.source).toContain('{@{}l|p{3cm}p{3cm}r@{}}');
    expect(store.source).toContain('  a & b & & c \\\\');
    await change('remove-column', 0);
    expect(store.source).toContain('{@{}p{3cm}p{3cm}r@{}}');
    expect(store.source).toContain('  b & & c \\\\\n  e & & f \\\\');
  });

  it('says why the last row cannot go', async () => {
    open(table('l', '  a \\\\'));
    const before = store.source;
    await change('remove-row');
    expect(store.source).toBe(before);
    expect(store.state.message).toBeTruthy();
  });
});

describe('clipboard', () => {
  const placed = '\\begin{textblock*}{5cm}(1cm,2cm)\n  Hi\n\\end{textblock*}';
  const clip = (entries: Record<string, string> = {}) => {
    const data = new Map(Object.entries(entries));
    return {
      getData: (type: string) => data.get(type) ?? '',
      setData: (type: string, value: string) => void data.set(type, value),
      files: [],
    } as unknown as DataTransfer;
  };

  it('pastes a copy next to its original and selects it', async () => {
    open(frame(placed));
    store.select(['0/0']);
    const data = clip();
    expect(commands.copy(store, data, false)).toBe(true);
    expect(data.getData('text/plain')).toBe(placed);
    commands.paste(store, data);
    await done();
    expect(store.source).toContain('{5cm}(1.5cm,2.5cm)');
    expect(store.slide!.elements).toHaveLength(2);
    expect(store.state.selection).toEqual(['0/1']);
  });

  it('pastes slides after the current one, without a second label', async () => {
    open(frame('\\label{x}a', 'A') + frame('b', 'B'));
    const data = clip();
    commands.copy(store, data, true);
    commands.paste(store, data);
    await done();
    expect(titles()).toEqual(['A', 'A', 'B']);
    expect(store.source.match(/\\label/g)).toHaveLength(1);
  });

  it.each([
    ['100% & more', '100\\% \\& more', 'text'],
    ['a\tb\nc\td', 'a & b', 'table'],
    ['\u2022 one\n\u2022 two', '\\item one', 'list'],
    ['\\begin{tikzpicture}\n\\end{tikzpicture}', '\\begin{tikzpicture}', 'tikz'],
  ])('reads %j from another program', async (text, expected, kind) => {
    open(frame(placed));
    commands.paste(store, clip({ 'text/plain': text }));
    await done();
    expect(store.source).toContain(expected);
    expect(store.slide!.elements.at(-1)!.kind).toBe(kind);
  });

  it('takes nothing from a clipboard that only looks like ours', async () => {
    open(frame('a'));
    const before = store.source;
    for (const text of ['{', '{"kind":"elements","items":[1]}', '{"kind":"x","items":[]}'])
      commands.paste(store, clip({ 'application/x-acadus-slides': text }));
    await done();
    expect(store.source).toBe(before);
  });
});

describe('exporting', () => {
  const progress = () => ({ signal: new AbortController().signal, report: () => undefined });

  it('makes the layers of a PowerPoint file at once, each in a lane of its own', async () => {
    open(frame('Text'));
    await expect(exportPowerPoint(store, 'editable', progress())).rejects.toThrow(/No TeX/);
    const layers = asked.filter(({ scope }) => scope === 'layer');
    expect(layers.map(({ lane }) => lane).sort()).toEqual(['all', 'elements', 'theme']);
  });

  it('needs one layer for pictures', async () => {
    open(frame('Text'));
    await expect(exportPowerPoint(store, 'pictures', progress())).rejects.toThrow(/No TeX/);
    expect(asked.filter(({ scope }) => scope === 'layer').map(({ lane }) => lane)).toEqual(['all']);
  });
});

describe('inserting', () => {
  it('centers a table that TeX arranges and places one among free elements', async () => {
    open(frame('Text'));
    commands.insertTable(store, 2, 2, true);
    await done();
    expect(store.source).toContain('\\begin{center}\n  \\begin{tabular}');
    expect(store.slide!.elements.map((e) => e.kind)).toEqual(['text', 'table']);
    open(frame('\\begin{textblock*}{5cm}(1cm,2cm)\n  Hi\n\\end{textblock*}'));
    commands.insertTable(store, 2, 2, true);
    await done();
    expect(store.slide!.elements[1]!.placement).toBeTruthy();
  });

  it('opens a new diagram in the diagram editor', async () => {
    open(frame('Text'));
    await commands.insertDiagram(store);
    expect(sent.at(-1)).toEqual({ name: 'editDiagram', payload: { figureIndex: 0 } });
  });
});

describe('components', () => {
  it('go behind the selected element, outside its columns, as one undo step', async () => {
    open(
      frame(
        '  \\begin{columns}\n    \\begin{column}{0.5\\textwidth}\n      Left\n    \\end{column}\n  \\end{columns}\n\n  After',
      ),
    );
    store.select(['0/0.0.0']);
    await commands.insertComponent(store, 'pipeline', false);
    await done();
    expect(store.deck!.slides[0]!.elements.map(({ kind }) => kind)).toEqual([
      'columns',
      'tikz',
      'text',
    ]);
    expect(labels).toEqual(['Insert pipeline']);
  });

  it('go on a new slide with a title of their own', async () => {
    open(frame('x', 'A') + frame('x', 'B'));
    await commands.insertComponent(store, 'timeline', true);
    await done();
    expect(titles()).toEqual(['A', 'Timeline', 'B']);
    expect(store.state.slide).toBe(1);
  });

  it('have pictures that were drawn from their present source', () => {
    const stamp = createHash('sha256').update(
      JSON.stringify(engine.COMPONENTS.map((c) => [c.id, c.source])),
    );
    const file = path.join(import.meta.dirname, '../../src/slides/dialogs/components.stamp');
    // When this fails, run node scripts/component-previews.mjs.
    expect(readFileSync(file, 'utf8').trim()).toBe(stamp.digest('hex'));
  });
});

describe('icons', () => {
  const [server, mail] = ICONS as [FoundIcon, FoundIcon];

  it('goes on the slide as a picture in the color of the theme, with TikZ loaded', async () => {
    open(frame('Text'));
    await commands.insertIcon(store, mail);
    await done();
    expect(store.source).toContain('\\usepackage{tikz}');
    expect(store.source).toContain('color=structure.fg] % Icon lucide:mail (Lucide, ISC license)');
    const placed = store.deck!.slides[0]!.elements.find(({ kind }) => kind === 'tikz')!;
    expect(commands.iconOf(store, placed)).toEqual({ icon: 'lucide:mail', color: 'structure.fg' });
    expect(labels).toEqual(['Insert icon']);
  });

  it('takes the place of a picture, and then of the icon with its color', async () => {
    open(frame('\\begin{center}\n  \\includegraphics[width=2cm]{a.png}\n\\end{center}'));
    const only = () => store.deck!.slides[0]!.elements[0]!;
    await commands.replaceWithIcon(store, only().id, server);
    await done();
    expect(store.source).not.toContain('includegraphics');
    expect(store.source).toContain('\\usepackage{tikz}');
    expect(store.source).toContain('\n  \\end{tikzpicture}\n');
    expect(commands.iconOf(store, only())?.icon).toBe('lucide:server');
    const { innerRange } = only();
    const text = store.source.slice(innerRange.from, innerRange.to);
    open(frame(text.replace('color=structure.fg', 'color=red')));
    await commands.replaceWithIcon(store, only().id, mail);
    await done();
    expect(commands.iconOf(store, only())).toEqual({ icon: 'lucide:mail', color: 'red' });
    expect(store.deck!.slides[0]!.elements).toHaveLength(1);
  });
});
