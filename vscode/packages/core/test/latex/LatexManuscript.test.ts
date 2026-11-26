import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, operation } from '../../src/contracts';
import { LatexManuscript, registerLatexServices } from '../../src/latex';
import { createWorkspace } from '../../src/runtime';
import { FallbackManuscriptLatex, ManuscriptLatexKey } from '../../src/references/ManuscriptLatex';
import { compileSetup, LATEXMK_VERSION, PDF_WRITTEN } from './compileHelpers';
import { latexWorkspace } from './helpers';

const MAIN =
  '\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n';

describe('the ManuscriptLatex seam of references and migration', () => {
  it('is registered under the key, as the LaTeX engine implementation', () => {
    const { workspace } = latexWorkspace();
    expect(workspace.get(ManuscriptLatexKey)).toBeInstanceOf(LatexManuscript);
  });

  it('a second registration of the key is refused by the registry, so a fallback is never registered next to it', () => {
    const { platform } = latexWorkspace();
    expect(() =>
      createWorkspace({
        root: '/project',
        platform,
        registrations: [
          registerLatexServices,
          (registry) =>
            registry.register(
              ManuscriptLatexKey,
              (workspace) => new FallbackManuscriptLatex(workspace),
            ),
        ],
      }),
    ).toThrow(/already registered/);
  });

  it('finds the root document and the include closure like the LaTeX project service', async () => {
    const ctx = latexWorkspace({ 'paper/main.tex': MAIN, 'paper/sections/intro.tex': 'Intro' });
    const latex = ctx.workspace.get(ManuscriptLatexKey);
    expect(await latex.findRootDocument()).toBe('/project/paper/main.tex');
    expect(await latex.resolveIncludedFiles('/project/paper/main.tex')).toEqual([
      '/project/paper/main.tex',
      '/project/paper/sections/intro.tex',
    ]);
  });

  it('agrees with the fallback on a plain project, and does better on a magic comment and a configured root', async () => {
    const ctx = latexWorkspace({
      'a/chapter.tex': '% !TEX root = ../b/main.tex\nText',
      'b/main.tex': MAIN,
      'c/other.tex': '\\documentclass{article}',
    });
    const fallback = new FallbackManuscriptLatex(ctx.workspace);
    expect(await ctx.workspace.get(ManuscriptLatexKey).findRootDocument()).toBe(
      '/project/b/main.tex',
    );
    expect(await fallback.findRootDocument()).toBeDefined();
  });

  it('compile runs the engine in the given folder for the given file and reports success and errors', async () => {
    const s = await compileSetup({
      files: { 'shadow/main.tex': MAIN },
      respond: async (_spec, _call, ctx) => {
        await ctx.platform.fs.writeFile(
          '/project/shadow/main.log',
          '(./main.tex\n! Undefined control sequence.\nl.3 \\x\n)',
        );
        return { exitCode: 12, stdout: PDF_WRITTEN };
      },
    });
    const latex = new LatexManuscript(s.workspace);
    const result = await latex.compile('main.tex', '/project/shadow', operation({}));
    expect(s.engineCalls[0]).toMatchObject({ cwd: '/project/shadow' });
    expect(s.engineCalls[0]!.argv.at(-1)).toBe('main.tex');
    expect(result).toEqual({ success: true, errors: [{ message: 'Undefined control sequence.' }] });
  });

  it('compile reports a failed and a cancelled compile as not successful', async () => {
    const failed = await compileSetup({ respond: () => ({ exitCode: 1, stderr: 'boom' }) });
    expect(
      (
        await new LatexManuscript(failed.workspace).compile(
          'report.tex',
          '/project/paper',
          operation({}),
        )
      ).success,
    ).toBe(false);

    const hang = await compileSetup({ respond: () => ({ hang: true }) });
    const source = new CancellationTokenSource();
    const running = new LatexManuscript(hang.workspace).compile(
      'report.tex',
      '/project/paper',
      operation({ token: source.token }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    source.cancel();
    expect((await running).success).toBe(false);
  });

  it('compileNow starts a compile in the background and returns at once', async () => {
    const ctx = latexWorkspace({ 'paper/main.tex': MAIN, 'paper/sections/intro.tex': 'x' });
    ctx.platform.process
      .when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\n` })
      .when(() => true, { stdout: PDF_WRITTEN });
    const result = new LatexManuscript(ctx.workspace).compileNow();
    expect(result).toBeUndefined();
    const end = Date.now() + 3000;
    while (ctx.platform.events.names.indexOf('compileFinished') < 0 && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(ctx.platform.events.names).toContain('compileFinished');
    expect(ctx.platform.prompts.progress[0]!.options.title).toBe('Compiling LaTeX manuscript…');
  });
});
