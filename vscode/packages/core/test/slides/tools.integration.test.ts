import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createWorkspaceResolver,
  registerOpsServices,
  type ServiceRegistration,
  TikzEngineKey,
  tikzEngineAt,
  TOOL_HANDLERS,
  TOOL_SPECS,
  Toolbox,
} from '../../src';
import type { ScriptedPrompts } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { poppler, realWorkspace, tex } from './setup';

const temp = useTempProjects();

const TALK = String.raw`\documentclass[aspectratio=169]{beamer}
\usepackage[absolute,overlay]{textpos}
\usepackage{acadus}
\title{A talk}
\begin{document}
\section{Work}
\begin{frame}{Fine}
  \begin{itemize}
    \item Accuracy \acadusvalue{acc}
    \item<2-> Second
  \end{itemize}
  \note{Say hello.}
\end{frame}
\begin{frame}{Bad}
  \begin{textblock*}{5cm}(13cm,3cm)
    This is a line that goes on beyond the edge of the slide
  \end{textblock*}
  \begin{textblock*}{4cm}(1cm,3cm)
    \rule{4cm}{2cm}
  \end{textblock*}
  \begin{textblock*}{4cm}(2cm,4cm)
    \tiny Covers and is small \acadusvalue{nothing}
  \end{textblock*}
\end{frame}
\begin{frame}{Tall}
  \rule{1cm}{9cm}
\end{frame}
\end{document}
`;

interface Finding {
  check: string;
  slide: number;
}

const engineFile = fileURLToPath(new URL('../../../tikz-engine/dist/engine.mjs', import.meta.url));

async function setup(
  files: Record<string, string> = {},
  registrations: readonly ServiceRegistration[] = [],
) {
  const made = await realWorkspace(
    temp,
    {
      'slides/talk.tex': TALK,
      'paper.tex': '\\documentclass{article}\\begin{document}x\\end{document}',
      'acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{91.2\\%}\n',
      ...files,
    },
    [registerOpsServices, ...registrations],
  );
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers: TOOL_HANDLERS,
    resolver: createWorkspaceResolver(
      () => [made.workspace],
      () => undefined,
    ),
    braveMode: () => false,
  });
  const call = async (name: string, args: Record<string, unknown>) => {
    const outcome = await toolbox.call(name, args);
    return {
      ...outcome,
      json: outcome.isError ? {} : (JSON.parse(outcome.text) as Record<string, unknown>),
    };
  };
  return { ...made, call };
}

describe.skipIf(!tex || !poppler)('the slide tools', () => {
  it('list decks and slides', async () => {
    const { call } = await setup();
    const { json } = await call('acadus_slides_list', {});
    expect(json).toEqual({ decks: [{ file: 'slides/talk.tex', title: 'A talk', slides: 3 }] });
    const one = await call('acadus_slides_list', { file: 'slides/talk.tex' });
    expect(one.json).toMatchObject({
      widthCm: 16,
      heightCm: 9,
      slides: [
        { slide: 0, title: 'Fine', section: 'Work', steps: 2, elements: ['list'], hasNotes: true },
        { slide: 1, title: 'Bad', steps: 1 },
        { slide: 2, title: 'Tall' },
      ],
    });
    const paper = await call('acadus_slides_list', { file: 'paper.tex' });
    expect(paper).toMatchObject({ isError: true, text: 'paper.tex has no slide.' });
  });

  it('measure a slide', async () => {
    const { call } = await setup();
    const { json } = await call('acadus_slides_inspect', { file: 'slides/talk.tex', slide: 0 });
    expect(json).toMatchObject({
      steps: 2,
      notes: ['Say hello.'],
      findings: [],
      values: [{ id: 'acc', value: '91.2\\%' }],
      elements: [
        {
          id: '0/0',
          kind: 'list',
          placed: false,
          items: [{ item: 0, text: 'Accuracy \\acadusvalue{acc}' }, { item: 1 }],
        },
      ],
    });
    const [element] = json['elements'] as { y: number; fontSizePt: number }[];
    expect(element!.y).toBeGreaterThan(1);
    expect(element!.fontSizePt).toBeCloseTo(10.95, 1);
    const wrong = await call('acadus_slides_inspect', { file: 'slides/talk.tex', slide: 3 });
    expect(wrong.text).toBe('slides/talk.tex has slides 0 to 2, not 3.');
  });

  it('find what is wrong in the whole deck', async () => {
    const { call } = await setup();
    const { json } = await call('acadus_slides_inspect', { file: 'slides/talk.tex' });
    const findings = json['findings'] as Finding[];
    expect(findings.map((f) => `${f.slide} ${f.check}`)).toEqual([
      '1 outside',
      '1 overlap',
      '1 small-text',
      '1 unknown-value',
      '2 overflow',
      '2 outside',
    ]);
  });

  it('name example text that nobody replaced', async () => {
    const { call } = await setup();
    await call('acadus_slides_create', { file: 'new.tex', template: 'default' });
    const { json } = await call('acadus_slides_inspect', { file: 'new.tex' });
    const findings = json['findings'] as (Finding & { message: string })[];
    const about = (slide: number) =>
      findings.filter((f) => f.check === 'placeholder' && f.slide === slide);
    expect(about(0)[0]?.message).toContain('"Your Institute" as institute');
    expect(about(1)).toEqual([]);
    const edited = await call('acadus_slides_edit', {
      file: 'new.tex',
      operations: [
        { op: 'setTitle', slide: 2, text: 'Tables go out of date' },
        { op: 'addSlide', layout: 'picture-text', at: 3 },
      ],
    });
    const added = edited.json['newFindings'] as Finding[];
    expect(added.filter((f) => f.check === 'placeholder').map((f) => f.slide)).toEqual([3, 3, 3]);
  });

  it.skipIf(!existsSync(engineFile))('measure the text in a picture', async () => {
    const node = (x: number, text: string, font = '') =>
      `\\node${font === '' ? '' : `[font=\\${font}]`} at (${x},0) {${text}};`;
    const picture = (body: string) => `\\begin{tikzpicture}${body}\\end{tikzpicture}`;
    const deck = [
      '\\documentclass{beamer}',
      '\\usepackage{tikz}',
      '\\begin{document}',
      `\\begin{frame}{Fine}${picture(node(0, 'large') + node(2, 'script', 'scriptsize'))}\\end{frame}`,
      `\\begin{frame}{Tiny}${picture(node(0, 'large') + node(2, 'tiny', 'tiny'))}\\end{frame}`,
      `\\begin{frame}{Scaled}\\scalebox{0.5}{${picture(node(0, 'half'))}}\\end{frame}`,
      `\\begin{frame}{Fitted}\\resizebox{\\textwidth}{!}{${picture(node(0, 'left') + node(24, 'right'))}}\\end{frame}`,
      `\\begin{frame}{Grown}\\resizebox{\\textwidth}{!}{${picture(node(0, 'a', 'tiny') + node(3, 'b', 'tiny'))}}\\end{frame}`,
      '\\end{document}',
      '',
    ].join('\n');
    const smallIn = async (registrations: readonly ServiceRegistration[]) => {
      const { call } = await setup({ 'pictures.tex': deck }, registrations);
      const { json } = await call('acadus_slides_inspect', { file: 'pictures.tex' });
      return (json['findings'] as (Finding & { message: string })[])
        .filter((f) => f.check === 'small-text')
        .map((f) => `${f.slide} ${f.message.split('. Below')[0]}`);
    };
    const small = await smallIn([
      (registry) => registry.register(TikzEngineKey, () => tikzEngineAt(engineFile)),
    ]);
    expect(small).toEqual([
      '1 1/0 (tikz) has text of 6 pt in the picture: "tiny"',
      expect.stringMatching(/^2 2\/0 \(tikz\) has text of 5\.\d+ pt in the picture: "half"$/),
      expect.stringMatching(
        /^3 3\/0 \(tikz\) has text of 4\.\d+ pt in the picture: "left", "right"$/,
      ),
    ]);
    expect(await smallIn([]), 'without the engine').toEqual([]);
  });

  it('edit tables, sections, columns and pictures', async () => {
    const deck = [
      '\\documentclass{beamer}',
      '\\begin{document}',
      '\\section{One}',
      '\\begin{frame}{Table}',
      '  \\begin{tabular}{lr} a & 1 \\\\ b & 2 \\\\ \\end{tabular}',
      '\\end{frame}',
      '\\section{Two}',
      '\\begin{frame}{Columns}',
      '  \\begin{columns}',
      '    \\column{4cm} Left',
      '    \\column{4cm} Right',
      '  \\end{columns}',
      '\\end{frame}',
      '\\section{Three}',
      '\\begin{frame}{Last} x \\end{frame}',
      '\\end{document}',
      '',
    ].join('\n');
    const { call, project } = await setup({ 'edits.tex': deck });
    const edited = await call('acadus_slides_edit', {
      file: 'edits.tex',
      operations: [
        { op: 'insertRow', element: '0/0', row: 1, cells: ['new', '7'] },
        { op: 'moveColumn', element: '0/0', column: 1, at: 0 },
        { op: 'takeOut', element: '1/0.1.0' },
        { op: 'moveElements', elements: ['1/0.1.0'], by: { x: 0, y: 2 } },
        {
          op: 'insertElement',
          slide: 0,
          content: { kind: 'tikz', source: '\\node (a) {a}; \\node[right=1cm of a] {b};' },
        },
        { op: 'deleteSlides', slides: [2] },
        { op: 'renameSection', section: 0, title: 'First' },
      ],
    });
    expect(edited.text).not.toContain('refused');
    expect(edited.json['errors']).toBeUndefined();
    const source = await readFile(project.resolve('edits.tex'), 'utf8');
    expect(source).toContain('{rl} 1 & a \\\\ 7 & new \\\\ 2 & b \\\\');
    expect(source).toContain('\\usetikzlibrary{positioning}');
    expect(source).toContain('\\section{First}');
    expect(source).not.toContain('columns');
    expect(edited.json['newFindings']).toMatchObject([{ check: 'empty-section', slide: 1 }]);
    const all = await call('acadus_slides_inspect', { file: 'edits.tex' });
    const findings = all.json['findings'] as (Finding & { message: string })[];
    expect(findings.map((f) => f.check)).toEqual(['empty-section']);
    expect(findings[0]?.message).toContain('Section 2 "Three"');
  });

  it('draw a step, and answer an error with its line', async () => {
    const { call, project } = await setup({
      'slides/broken.tex': TALK.replace('Second', '\\nosuchcommand'),
    });
    const drawn = await call('acadus_slides_render', {
      file: 'slides/talk.tex',
      slide: 0,
      step: 1,
      widthPx: 640,
    });
    expect(drawn.json).toMatchObject({ ok: true, step: 1, steps: 2 });
    const png = await readFile(drawn.json['png'] as string);
    expect(png.readUInt32BE(16)).toBe(640);
    expect(drawn.images).toHaveLength(1);
    const beyond = { file: 'slides/talk.tex', slide: 0, step: 3 };
    expect((await call('acadus_slides_render', beyond)).text).toContain('steps 1 to 2');
    const broken = await call('acadus_slides_render', { file: 'slides/broken.tex', slide: 0 });
    expect(broken.json).toMatchObject({ ok: false, errors: [{ line: 10 }] });
    expect(project.dir).not.toBe('');
  });

  it('start a deck, change its look and save it as a template', async () => {
    const { call, project, platform } = await setup();
    const made = await call('acadus_slides_create', { file: 'new/deck.tex', title: 'New' });
    expect(made.json).toMatchObject({ file: 'new/deck.tex', template: 'default', title: 'New' });
    const again = await call('acadus_slides_create', { file: 'new/deck.tex' });
    expect(again.text).toBe('deck.tex exists already.');
    expect((await call('acadus_slides_create', { file: '../x.tex' })).isError).toBe(true);

    const apply = { action: 'apply', template: 'night', file: 'new/deck.tex' };
    const text = () => readFile(project.resolve('new/deck.tex'), 'utf8');
    const before = await text();
    const plan = await call('acadus_slides_templates', { ...apply, dryRun: true });
    expect(plan.json).toMatchObject({ changed: true, dryRun: true });
    expect(await text()).toBe(before);
    expect((await call('acadus_slides_templates', apply)).json).toMatchObject({ changed: true });
    expect(await text()).not.toBe(before);

    const add = { action: 'add', from: 'new/deck.tex', name: 'Ours' };
    const added = await call('acadus_slides_templates', add);
    expect(added.json).toMatchObject({
      template: { id: 'ours', origin: 'project' },
      folder: '.acadus/slide-templates/ours',
    });
    const listed = await call('acadus_slides_templates', {});
    expect((listed.json['templates'] as { id: string }[]).map((t) => t.id)).toContain('ours');
    expect((await call('acadus_slides_templates', { action: 'apply' })).text).toContain(
      'needs template',
    );
    // A personal template is written outside the project.
    const prompts = platform.prompts as ScriptedPrompts;
    prompts.willConfirm(false).willConfirm(true);
    const refused = await call('acadus_slides_templates', { ...add, to: 'personal' });
    expect(refused.text).toBe('The user declined: add a slide template.');
    const personal = await call('acadus_slides_templates', { ...add, to: 'personal', name: 'Me' });
    expect(personal.json).toMatchObject({ template: { origin: 'personal' } });
  });

  it('export inside the project, and elsewhere only when the person agrees', async () => {
    const { call, project, home, platform } = await setup();
    const file = 'slides/talk.tex';
    const pptx = await call('acadus_slides_export', { file });
    expect(pptx.json).toMatchObject({ ok: true, output: 'slides/talk.pptx', slides: 3 });
    expect((await readFile(project.resolve('slides/talk.pptx'))).toString('latin1', 0, 2)).toBe(
      'PK',
    );
    expect((await call('acadus_slides_export', { file })).text).toContain('Pass overwrite');
    const pdf = { file, format: 'pdf', overwrite: true };
    expect(
      (await call('acadus_slides_export', { ...pdf, output: 'out/a.pdf' })).json,
    ).toMatchObject({ ok: true, output: 'out/a.pdf' });
    expect((await call('acadus_slides_export', { ...pdf, output: 'a.tex' })).isError).toBe(true);

    // Also when a folder of the project leads outside.
    await mkdir(home.resolve('elsewhere'));
    await symlink(home.resolve('elsewhere'), project.resolve('link'));
    const prompts = platform.prompts as ScriptedPrompts;
    for (const output of [home.resolve('b.pdf'), 'link/b.pdf']) {
      prompts.willConfirm(false);
      const refused = await call('acadus_slides_export', { ...pdf, output });
      expect(refused.text).toContain('The user declined');
    }
    prompts.willConfirm(true);
    const outside = await call('acadus_slides_export', { ...pdf, output: home.resolve('b.pdf') });
    expect(outside.json).toMatchObject({ ok: true, output: home.resolve('b.pdf') });
  });
  it('edit slides, compile what changed, and report only new findings', async () => {
    const { call, project } = await setup();
    const file = 'slides/talk.tex';
    const text = () => readFile(project.resolve(file), 'utf8');
    const edit = (operations: unknown[], more = {}) =>
      call('acadus_slides_edit', { file, operations, ...more });
    const { hash } = (await call('acadus_slides_list', { file })).json;

    const plan = await edit([{ op: 'setTitle', slide: 1, text: 'Still bad' }], { dryRun: true });
    expect(plan.json).toMatchObject({ changed: true, hash, changedSlides: [1], newFindings: [] });
    expect(plan.json['remainingFindings']).toBe(4);
    expect(await text()).toBe(TALK);

    const done = await edit(
      [
        { op: 'addSlide', at: 1, title: 'New', body: 'Words' },
        {
          op: 'insertElement',
          slide: 0,
          content: { kind: 'text', text: 'Note' },
          x: 14,
          y: 6,
          width: 4,
        },
        { op: 'setNotes', slide: 0, text: '' },
        { op: 'moveElements', elements: ['1/1'], by: { x: 0, y: 1 } },
        { op: 'setSteps', element: '0/0', item: 0, steps: '3-' },
      ],
      { expectedHash: hash },
    );
    expect(done.json).toMatchObject({ changed: true, slides: 4, changedSlides: [0, 1, 2] });
    expect(done.json['errors']).toBeUndefined();
    const after = await text();
    expect(after).toContain('\\begin{textblock*}{4cm}(1cm,4cm)');
    expect(after).toContain('\\item<3-> Accuracy');
    expect(after).not.toContain('Say hello');

    const late = await edit([{ op: 'deleteSlides', slides: [0] }], { expectedHash: hash });
    expect(late.text).toContain('changed since you read it');
    const refused = await edit([
      { op: 'setTitle', slide: 0, text: 'Other' },
      { op: 'insertElement', slide: 0, content: { kind: 'list' } },
    ]);
    expect(refused.text).toBe(
      'Operation 2 (insertElement) was refused: New content of the kind list needs items: a list of texts. Nothing was changed.',
    );
    const missing = await edit([
      { op: 'setTitle', slide: 0, text: 'Other' },
      { op: 'setText', element: '0/9', text: 'x' },
      { op: 'nothing' },
    ]);
    expect(missing.isError).toBe(true);
    expect(await text()).toBe(after);

    const wrong = await edit([{ op: 'setTitle', slide: 1, text: '\\nosuchcommand' }]);
    expect(wrong.json['errors']).toMatchObject([
      { message: expect.stringContaining('nosuchcommand') as string },
    ]);
  });

  it('run side by side', async () => {
    const { call } = await setup();
    const drawn = await Promise.all(
      [0, 1, 2].map((slide) => call('acadus_slides_render', { file: 'slides/talk.tex', slide })),
    );
    expect(drawn.map((d) => d.json['ok'])).toEqual([true, true, true]);
  });
});
