import { describe, expect, it } from 'vitest';
import { LaTeXProjectServiceKey, registerLatexServices } from '../../src';
import { NO_OPERATION } from '../../src/contracts';
import { latexWorkspace } from '../latex/helpers';
import { producer, propagationFixture, valueArtifact } from '../propagation/fakes';
import { provenanceProject, recordFingerprint } from '../support/projects';

const PAPER =
  '\\documentclass{article}\n\\begin{document}\nWe reach \\acadusvalue{acc}.\n\\end{document}\n';
const TALK = [
  '\\documentclass[aspectratio=169]{beamer}',
  '\\usepackage{acadus}',
  '\\begin{document}',
  '\\begin{frame}{Result}',
  '  \\begin{itemize}',
  '    \\item<2-> Accuracy \\acadusvalue{acc}',
  '  \\end{itemize}',
  '',
  '  % acadus:figure id=fig',
  '  \\includegraphics<2>[width=3cm]{../figures/fig.png}',
  '\\end{frame}',
  '\\end{document}',
].join('\n');

describe('a deck beside the manuscript', () => {
  it('is not taken for the manuscript, and is its own root', async () => {
    const ctx = latexWorkspace({
      'a/talk.tex': TALK,
      'a/part.tex': '% !TEX root = talk.tex\nText',
      'thesis.tex': '% \\documentclass{beamer}\n\\documentclass{book}\n',
    });
    const project = ctx.workspace.get(LaTeXProjectServiceKey);
    expect(await project.findRootDocument()).toBe('/project/thesis.tex');
    expect(await project.resolveRootFor('/project/a/part.tex')).toBe('/project/a/talk.tex');
    await ctx.platform.settings.update('acadus.latex.rootDocument', 'thesis.tex', 'workspace');
    expect(await project.resolveRootFor('/project/a/talk.tex')).toBe('/project/a/talk.tex');
  });

  it('is the manuscript when there is nothing else', async () => {
    for (const files of [
      { 'talk.tex': TALK },
      { 'part.tex': '% !TEX root = talk.tex\nText', 'talk.tex': TALK },
    ]) {
      const ctx = latexWorkspace(files as Record<string, string>);
      expect(await ctx.workspace.get(LaTeXProjectServiceKey).findRootDocument()).toBe(
        '/project/talk.tex',
      );
    }
  });

  it('has its values and figures bound and made stale like those of the paper', async () => {
    const project = provenanceProject(
      {
        '.acadus/manifest.yaml': [
          'version: 1',
          'producers:',
          '  - id: train',
          '    script: train.py',
          '    inputs: [train.py]',
          '    artifacts:',
          '      - { id: acc, kind: value, path: m.json, selector: $.accuracy, format: ".1f" }',
          '      - { id: fig, kind: figure, path: figures/fig.png }',
          '',
        ].join('\n'),
        'train.py': 'print(1)',
        'm.json': '{"accuracy": 91.2}',
        'figures/fig.png': 'png',
        'main.tex': PAPER,
        'slides/talk.tex': TALK,
        'acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{91.2}\n',
      },
      { registrations: [registerLatexServices] },
    );
    await project.graph.rebuild();
    const bindings = project.graph.graph().bindings;
    expect(bindings.map((b) => [b.manuscriptPath, b.artifactId, b.renderedText ?? null])).toEqual(
      expect.arrayContaining([
        ['main.tex', 'acc', '91.2'],
        ['slides/talk.tex', 'acc', '91.2'],
        ['slides/talk.tex', 'fig', null],
      ]),
    );
    await recordFingerprint(project, project.graph.graph().producers[0]!);
    await project.detector.recomputeAll();
    expect(await project.detector.allStale()).toEqual([]);
    await project.platform.fs.writeFile('/project/train.py', 'print(2)');
    await project.detector.recomputeAll();
    expect((await project.detector.allStale()).map((s) => s.artifactId).sort()).toEqual([
      'acc',
      'fig',
    ]);
  });

  it('gets new values, and wording proposals, when only the deck uses them', async () => {
    let accuracy = 0.9;
    const f = propagationFixture(
      {
        'train.py': 'x',
        'm.json': '{"accuracy": 0.9}',
        'main.tex': '\\documentclass{article}\n',
        'slides/talk.tex': TALK.replace('\\acadusvalue{acc}', '0.9 and \\acadusvalue{acc}'),
      },
      [producer('train', 'train.py', [valueArtifact('acc', 'm.json', '$.accuracy')], ['train.py'])],
      (fx) => {
        fx.platform.settings.setRaw('acadus.ai.rewriteOnRegenerate', true, 'user');
        fx.execution.handler = async () => {
          await fx.write('m.json', `{"accuracy": ${accuracy}}`);
          return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
        };
        fx.rewrite.handler = (r) => r.sentence.replace(r.oldValue, r.newValue);
      },
    );
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(await f.read('acadus-values.tex')).toContain('{0.9}');
    accuracy = 0.95;
    const second = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(await f.read('acadus-values.tex')).toContain('{0.95}');
    expect(second.proposedRewrites.map((r) => r.manuscriptPath)).toEqual(['slides/talk.tex']);
  });
});
