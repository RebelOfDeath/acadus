import path from 'node:path';
import type { ProcessSpec } from '../../src/contracts';
import { BiberThinCopy, LaTeXCompilationService } from '../../src/latex';
import { type FakeResponse } from '../../src/testing';
import { latexWorkspace, type LatexTestWorkspace } from './helpers';

export const FAT_HEADER = Uint8Array.from([0xca, 0xfe, 0xba, 0xbe]);

/** latexmk's `--version` answer, so the engine counts as installed. */
export const LATEXMK_VERSION = 'Latexmk, John Collins, 25 Feb. 2025. Version 4.86';

export interface CompileSetup extends LatexTestWorkspace {
  service: LaTeXCompilationService;
  biber: BiberThinCopy;
  /** The PATH value latexmk got on each compile run (`undefined`: inherited unchanged). */
  runs: (string | undefined)[];
  /** Every engine run, in order. */
  engineCalls: ProcessSpec[];
}

export interface CompileSetupOptions {
  osName?: string;
  engine?: 'latexmk' | 'pdflatex' | 'xelatex' | 'lualatex';
  files?: Record<string, string>;
  /** Called for every engine run (not the version probes). */
  respond: (
    spec: ProcessSpec,
    call: number,
    ctx: CompileSetup,
  ) => FakeResponse | Promise<FakeResponse>;
}

/** A compile service over in-memory files and a fake process runner, with a universal biber in `/texbin`. */
export async function compileSetup(options: CompileSetupOptions): Promise<CompileSetup> {
  const base = latexWorkspace({
    'paper/report.tex':
      '\\documentclass{article}\\begin{document}\\cite{smith2024}\\end{document}\n',
    ...options.files,
  });
  const { platform } = base;
  if (options.engine) await platform.settings.update('acadus.latex.engine', options.engine, 'user');
  platform.fs.setFile('/texbin/biber', FAT_HEADER);

  const biber = new BiberThinCopy({
    fs: platform.fs,
    process: platform.process,
    env: { platform: 'darwin', arch: 'arm64', homeDir: '/home/tester' },
    osName: options.osName ?? 'Mac OS X',
    osArch: 'aarch64',
    cacheRoot: '/cache/biber',
    locateBiber: () => Promise.resolve('/texbin/biber'),
    hooks: {
      readHeader: () => Promise.resolve(FAT_HEADER),
      isExecutable: async (file) => (await platform.fs.stat(file)) !== undefined,
      makeExecutable: () => Promise.resolve(),
    },
  });
  const service = new LaTeXCompilationService(base.workspace, { biberThinCopy: biber });
  const setup: CompileSetup = { ...base, service, biber, runs: [], engineCalls: [] };

  const isProbe = (spec: ProcessSpec) => spec.argv[1] === '--version' || spec.argv[1] === 'help';
  platform.process
    .when(
      (spec) => spec.argv[0] === '/usr/bin/lipo',
      async (spec) => {
        await platform.fs.writeFile(spec.argv[spec.argv.indexOf('-output') + 1] as string, 'thin');
        return {};
      },
    )
    .when((spec) => isProbe(spec) && path.basename(spec.argv[0] as string).startsWith('latexmk'), {
      stdout: `${LATEXMK_VERSION}\n`,
    })
    .when((spec) => isProbe(spec) && path.basename(spec.argv[0] as string).startsWith('biber'), {
      stdout: 'biber version: 2.21\n',
    })
    .when((spec) => isProbe(spec), { stdout: 'pdfTeX 3.14159265\n' })
    .when(
      () => true,
      (spec) => {
        const call = setup.engineCalls.length;
        setup.engineCalls.push(spec);
        setup.runs.push(spec.env?.['PATH']);
        return options.respond(spec, call, setup);
      },
    );
  return setup;
}

export const PDF_WRITTEN = 'Output written on report.pdf (1 page, 20000 bytes).\n';
export const LIPO_STDERR =
  'usage: lipo <input_file> <command> [<options> ...]\nbiber: extracting arm64 binary with lipo failed (wstatus=256)\n';

export async function writeLog(
  ctx: LatexTestWorkspace,
  text: string,
  name = 'paper/report.log',
): Promise<void> {
  await ctx.platform.fs.writeFile(ctx.abs(name), text);
}
