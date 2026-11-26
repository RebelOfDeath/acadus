import { describe, expect, it } from 'vitest';
import { figureArtifact, producer, valueArtifact } from '../propagation/fakes';
import { LATEXMK_VERSION, PDF_WRITTEN } from '../latex/compileHelpers';
import { expectResultShape } from './resultShape';
import { opsFixture } from './opsFixture';

const TEX = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\begin{figure}',
  '  \\includegraphics[width=\\linewidth]{figures/loss.pdf}',
  '\\end{figure}',
  '\\end{document}',
  '',
].join('\n');

const PRODUCER = producer('p', 's.py', [
  figureArtifact('fig_loss', 'figures/loss.pdf'),
  valueArtifact('acc', 'm.json', '$.a'),
]);

const setup = (tex = TEX, extra: Record<string, string> = {}) =>
  opsFixture({ '.acadus/manifest.yaml': 'version: 1\n', 'paper/main.tex': tex, ...extra }, [
    PRODUCER,
  ]);

function compilable(
  f: ReturnType<typeof setup>,
  response: () => object = () => ({ stdout: PDF_WRITTEN }),
) {
  f.platform.process.when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\n` }).when(
    () => true,
    async () => {
      const answer = response() as { exitCode?: number };
      if (!answer.exitCode) await f.platform.fs.writeFile('/project/paper/main.pdf', 'pdf');
      return answer;
    },
  );
}

describe('ManuscriptToolset (AGT-44)', () => {
  it('acadus_compile_manuscript runs under a cancellable progress titled Acadus: compiling manuscript and has exactly the report fields', async () => {
    const f = setup();
    compilable(f);
    const outcome = await f.call('acadus_compile_manuscript');
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_compile_manuscript', outcome.json);
    expect(outcome.json).toMatchObject({
      success: true,
      rootDocument: 'paper/main.tex',
      pdfPath: 'paper/main.pdf',
    });
    expect(f.platform.prompts.progress[0]?.options).toMatchObject({
      title: 'Acadus: compiling manuscript',
      cancellable: true,
    });
  });

  it('a failed compile reports errors and no outputTail when an error explains it', async () => {
    const f = setup();
    compilable(f, () => ({ exitCode: 12, stdout: 'out' }));
    await f.platform.fs.writeFile(
      '/project/paper/main.log',
      '(./main.tex\n! Undefined control sequence.\nl.3 \\x\n)',
    );
    const outcome = await f.call('acadus_compile_manuscript');
    expectResultShape('acadus_compile_manuscript', outcome.json);
    expect(outcome.json).toMatchObject({
      success: false,
      errors: [{ message: 'Undefined control sequence.', file: 'paper/main.tex', line: 3 }],
      outputTail: '',
    });
  });

  it('errors without a root document with the Kotlin text', async () => {
    const f = opsFixture({ 'notes.tex': 'x' }, []);
    const outcome = await f.call('acadus_compile_manuscript');
    expect(outcome).toMatchObject({
      isError: true,
      text: "No LaTeX root document found (a .tex file with \\documentclass, or a '% !TEX root=' comment).",
    });
  });

  it('cancelling the call mid-compile stops it', async () => {
    const f = setup();
    f.platform.process
      .when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\n` })
      .when(() => true, { hang: true });
    const controller = new AbortController();
    const pending = f.toolbox.call('acadus_compile_manuscript', {}, { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 30));
    controller.abort();
    const outcome = await pending;
    expect(JSON.parse(outcome.text)).toMatchObject({ success: false });
  });

  it('acadus_bind_figure inserts the comment, returns the binding and a second call refuses', async () => {
    const f = setup();
    const outcome = await f.call('acadus_bind_figure', {
      texFile: 'paper/main.tex',
      line: 4,
      artifactId: 'fig_loss',
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expectResultShape('acadus_bind_figure', outcome.json);
    expect(outcome.json).toEqual({
      artifactId: 'fig_loss',
      file: 'paper/main.tex',
      line: 4,
      renderedText: null,
    });
    expect((await f.read('paper/main.tex')).split('\n')[3]).toBe('  % acadus:figure id=fig_loss');
    const again = await f.call('acadus_bind_figure', {
      texFile: 'paper/main.tex',
      line: 5,
      artifactId: 'fig_loss',
    });
    expect(again.text).toContain('is already bound');
    expect(f.staleness.recomputes).toBeGreaterThan(0);
  });

  it('keeps CRLF line endings and accepts a Windows-style separator', async () => {
    const f = setup(TEX.replaceAll('\n', '\r\n'));
    const outcome = await f.call('acadus_bind_figure', {
      texFile: 'paper\\main.tex',
      line: 4,
      artifactId: 'fig_loss',
    });
    expect(outcome.isError, outcome.text).toBe(false);
    const text = await f.read('paper/main.tex');
    expect(text).toContain('  % acadus:figure id=fig_loss\r\n  \\includegraphics');
    expect(text.replaceAll('\r\n', '').includes('\n')).toBe(false);
  });

  it('refuses a value artifact, an unknown artifact, a line out of range, and a line without includegraphics', async () => {
    const f = setup();
    const call = (args: object) =>
      f.call('acadus_bind_figure', {
        texFile: 'paper/main.tex',
        line: 4,
        artifactId: 'fig_loss',
        ...args,
      });
    expect((await call({ artifactId: 'acc' })).text).toBe(
      "'acc' is a value artifact; bind it by writing \\acadusvalue{acc} in the text.",
    );
    expect((await call({ artifactId: 'zzz' })).text).toBe(
      "Unknown artifact 'zzz'. acadus_list_artifacts lists the declared artifacts.",
    );
    expect((await call({ line: 99 })).text).toBe("Line 99 is outside 'paper/main.tex' (1 to 7).");
    expect((await call({ line: 1 })).text).toBe(
      "Line 1 of 'paper/main.tex' has no \\includegraphics to bind.",
    );
    expect((await call({ texFile: 'paper/none.tex' })).text).toBe(
      "'paper/none.tex' is not an existing .tex file.",
    );
  });

  it('refuses paths outside the project, also through a symbolic link (AGT-27)', async () => {
    const f = setup();
    await f.platform.fs.writeFile('/outside.tex', '\\includegraphics{x}');
    const escaped = await f.call('acadus_bind_figure', {
      texFile: '../outside.tex',
      line: 1,
      artifactId: 'fig_loss',
    });
    expect(escaped.text).toBe("Path '../outside.tex' is outside the project directory.");
    f.platform.fs.setFile('/elsewhere/leak.tex', '\\includegraphics{x}\n');
    f.platform.fs.symlink('/elsewhere', '/project/link');
    const linked = await f.call('acadus_bind_figure', {
      texFile: 'link/leak.tex',
      line: 1,
      artifactId: 'fig_loss',
    });
    expect(linked.text).toBe("Path 'link/leak.tex' is outside the project directory.");
    expect(await f.platform.fs.readText('/elsewhere/leak.tex')).toBe('\\includegraphics{x}\n');
  });

  it('needs an Acadus project (AGT-21)', async () => {
    const f = opsFixture({ 'paper/main.tex': TEX }, [PRODUCER]);
    const outcome = await f.call('acadus_bind_figure', {
      texFile: 'paper/main.tex',
      line: 4,
      artifactId: 'fig_loss',
    });
    expect(outcome.text).toBe(
      'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
    );
  });

  it('works in a file name with spaces and unicode', async () => {
    const f = setup('\\documentclass{article}\n\\includegraphics{a}\n', {
      'my paper/ü.tex': '\\includegraphics{a}\n',
    });
    const outcome = await f.call('acadus_bind_figure', {
      texFile: 'my paper/ü.tex',
      line: 1,
      artifactId: 'fig_loss',
    });
    expect(outcome.json).toMatchObject({ file: 'my paper/ü.tex' });
  });
});
