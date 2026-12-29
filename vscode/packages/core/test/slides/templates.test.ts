import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { SlideTemplateServiceKey } from '../../src';
import { FakeProcessRunner } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { realWorkspace } from './setup';

const temp = useTempProjects();

/** Without TeX: `kpsewhich` knows the names in `installed`, and every other program is missing. */
async function setup(files: Record<string, string> = {}, lacking = /^$/) {
  const process = new FakeProcessRunner();
  process.when(['kpsewhich', '**'], (spec) => ({
    stdout: spec.argv
      .slice(1)
      .filter((f) => !lacking.test(f))
      .map((f) => `/tex/${f}\n`)
      .join(''),
    exitCode: 1,
  }));
  const made = await realWorkspace(temp, files, [], { process });
  return { ...made, process, templates: made.workspace.get(SlideTemplateServiceKey) };
}

const MINE = `\\documentclass{beamer}
\\usetheme{house}
\\usepackage{helper}
\\usepackage{booktabs}
\\graphicspath{{img/}}
\\logo{\\includegraphics{logo}}
\\begin{document}
\\begin{frame}x\\end{frame}
\\end{document}
`;
const DECK = {
  'talks/me.tex': MINE,
  'talks/beamerthemehouse.sty': '\\RequirePackage{deeper}\n\\setbeamertemplate{logo}{}\n',
  'talks/helper.sty': '\\includegraphics{../secret.png}',
  'talks/deeper.sty': '% deeper',
  'talks/unrelated.sty': 'x',
  'talks/img/logo.png': 'PNG',
  'talks/fonts/Own.ttf': 'font',
  'secret.png': 'no',
};

describe('slide templates', () => {
  it('lists the built-in ones, each with a description, a picture and what is missing', async () => {
    const { templates, process } = await setup({}, /focus/);
    const all = await templates.list();
    expect(all.length).toBeGreaterThanOrEqual(10);
    for (const t of all) {
      expect(t.origin).toBe('built-in');
      expect(t.name).not.toBe(t.id);
      expect(t.description.length, t.id).toBeGreaterThan(20);
      expect(await templates.preview(t), t.id).toMatch(/^data:image\/png;base64,/);
      expect(t.missing, t.id).toEqual(
        t.id === 'focus' ? [{ file: 'beamerthemefocus.sty', package: 'beamertheme-focus' }] : [],
      );
    }
    // One question for all of them, and none for what is known.
    expect(process.callsTo('kpsewhich')).toHaveLength(1);
  });

  it('writes a deck with its title and acadus.sty, and overwrites nothing', async () => {
    const { project, templates } = await setup();
    const file = project.resolve('slides/talk.tex');
    const made = await templates.create('page', file, { title: 'On $x$', author: 'A \\and B' });
    expect(made.warnings).toEqual([]);
    const text = await readFile(file, 'utf8');
    expect(text).toContain('\\title{On $x$}');
    expect(text).toContain('\\author{A \\and B}');
    expect(text).not.toContain('InputIfFileExists{');
    expect((await readdir(project.resolve('slides'))).sort()).toEqual(['acadus.sty', 'talk.tex']);
    await expect(templates.create('page', file)).rejects.toThrow('exists already');
    await expect(
      templates.create('page', project.resolve('b.tex'), { title: 'a}b' }),
    ).rejects.toThrow('unbalanced');
    await expect(templates.create('../page', project.resolve('b.tex'))).rejects.toThrow(
      'There is no template',
    );
  });

  it('says where the values are when acadus.sty would not find them', async () => {
    const { project, templates, platform } = await setup();
    await platform.settings.update(
      'acadus.latex.generatedValuesPath',
      'paper/acadus-values.tex',
      'workspace',
    );
    const file = project.resolve('slides/talk.tex');
    await templates.create('default', file);
    expect(await readFile(file, 'utf8')).toContain(
      '\\usepackage{acadus}\n\\InputIfFileExists{../paper/acadus-values.tex}{}{}\n',
    );
  });

  it('saves a deck with the files it needs, and makes decks from it', async () => {
    const { project, home, templates } = await setup(DECK);
    const { template, notes } = await templates.add({
      from: project.resolve('talks/me.tex'),
      source: MINE.replace('{x', '{unsaved x'),
      to: 'personal',
      name: 'Häuser & Co',
    });
    expect(template).toMatchObject({
      id: 'hauser-co',
      name: 'Häuser & Co',
      origin: 'personal',
      folder: home.resolve('.acadus/slide-templates/hauser-co'),
      missing: [],
    });
    expect(notes).toEqual([
      '../secret.png is outside the folder of the deck or a link, so it was not copied.',
    ]);
    const files = ['beamerthemehouse.sty', 'deeper.sty', 'fonts', 'helper.sty', 'img'];
    expect((await readdir(template.folder)).sort()).toEqual(
      [...files, 'main.tex', 'template.json'].sort(),
    );

    // A file in the way stops everything.
    await mkdir(project.resolve('new'));
    await writeFile(project.resolve('new/helper.sty'), 'different');
    await expect(templates.create('hauser-co', project.resolve('new/a.tex'))).rejects.toThrow(
      'helper.sty',
    );
    expect(await readdir(project.resolve('new'))).toEqual(['helper.sty']);
    await templates.create('hauser-co', project.resolve('other/a.tex'));
    expect((await readdir(project.resolve('other'))).sort()).toEqual(['a.tex', ...files].sort());
    // Again with the same name: a new folder.
    const again = await templates.add({
      from: project.resolve('talks/me.tex'),
      to: 'project',
      name: 'Häuser & Co',
    });
    expect(again.template).toMatchObject({ id: 'hauser-co-2', origin: 'project' });
  });

  it('adds a folder without following links, and refuses one without a clear document', async () => {
    const { project, templates } = await setup({
      'in/deck.tex': MINE,
      'in/part.tex': 'just text',
      'in/run.sh': 'rm',
      'in/template.json': '{"name": "From \\n folder", "packages": ["../evil", "house", 3]}',
      'secret.txt': 'secret',
      'two/a.tex': MINE,
      'two/b.tex': MINE,
      'none/a.sty': '',
    });
    await symlink(project.resolve('secret.txt'), project.resolve('in/notes.txt'));
    const { template, notes } = await templates.add({ from: project.resolve('in'), to: 'project' });
    expect(template).toMatchObject({ id: 'from-folder', name: 'From folder' });
    expect(notes).toEqual(['notes.txt is a link and was left out.']);
    expect((await readdir(template.folder)).sort()).toEqual([
      'main.tex',
      'part.tex',
      'template.json',
    ]);
    expect(JSON.parse(await readFile(`${template.folder}/template.json`, 'utf8'))).toMatchObject({
      packages: [{ file: 'house.sty' }],
    });
    await expect(templates.add({ from: project.resolve('two'), to: 'project' })).rejects.toThrow(
      'several documents',
    );
    await expect(templates.add({ from: project.resolve('none'), to: 'project' })).rejects.toThrow(
      'no .tex file',
    );
    // A template folder whose document is a link does not count.
    await mkdir(project.resolve('.acadus/slide-templates/bad'), { recursive: true });
    await symlink(
      project.resolve('in/deck.tex'),
      project.resolve('.acadus/slide-templates/bad/main.tex'),
    );
    expect((await templates.list()).map((t) => t.id)).not.toContain('bad');
  });

  it('changes the theme of a deck and copies what the theme needs', async () => {
    const { project, templates } = await setup(DECK, /house/);
    await templates.add({ from: project.resolve('talks/me.tex'), to: 'project', name: 'House' });
    const deck = {
      file: project.resolve('d/deck.tex'),
      source: '\\documentclass{beamer}\n\\usetheme{Madrid}\n\\begin{document}\n\\end{document}\n',
    };
    const plan = await templates.apply('house', deck, { dryRun: true });
    expect(plan.copied).toHaveLength(5);
    await expect(readdir(project.resolve('d'))).rejects.toThrow();
    const done = await templates.apply('house', deck);
    expect(done.edit.source).toContain('\\usetheme{house}');
    expect(done.edit.source).not.toContain('Madrid');
    expect((await readdir(project.resolve('d'))).sort()).toContain('beamerthemehouse.sty');
    expect(done.warnings).toEqual([]);
    await expect(templates.apply('house', { ...deck, source: 'part' })).rejects.toThrow('preamble');
    const metropolis = await setup({}, /metropolis/);
    expect(
      (await metropolis.templates.apply('metropolis', deck, { dryRun: true })).warnings,
    ).toEqual([
      'The template needs beamerthememetropolis.sty, which this TeX installation does not have. It is in the package beamertheme-metropolis.',
    ]);
  });
});
