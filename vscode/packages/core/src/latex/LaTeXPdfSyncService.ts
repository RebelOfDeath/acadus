import { createHash } from 'node:crypto';
import path from 'node:path';
import { type AcadusWorkspace, type Operation, NO_OPERATION, serviceKey } from '../contracts';
import { type LatexState, latexStateSchema } from '../schemas/graph';
import { safeParse } from '../schemas/common';
import {
  type CompilationResult,
  compileSucceeded,
  failedCompileResult,
  formatFailureLog,
  pdfProduced,
} from './CompilationResult';
import { LaTeXCompilationServiceKey } from './LaTeXCompilationService';
import { LaTeXProjectServiceKey } from './LaTeXProjectService';
import { stripTexSuffix } from './paths';
import { LaTeXValuePropagator } from './LaTeXValuePropagator';

/** `.acadus/latex-state.json`, shared with the PyCharm plugin. */
const STATE_PATH = ['.acadus', 'latex-state.json'] as const;

/** The result of asking for a compile: it ran, or another compile was already running. */
export type CompileRun =
  { readonly busy: false; readonly result: CompilationResult } | { readonly busy: true };

/**
 * Tracks whether the manuscript PDF is up to date with the sources and propagated values, runs one compile
 * at a time, and records the compile state in `.acadus/latex-state.json`. Kotlin: `LaTeXPdfSyncService`.
 *
 * What it leaves to the extension: the notifications that report a compile result (MAN-47) and the triggers
 * (file watcher, activation, commands; MAN-50). The extension calls {@link compile} for a command or a
 * banner, and {@link onInputChanged} and {@link onValuesWritten} when sources or values changed.
 */
export class LaTeXPdfSyncService {
  private compiling = false;
  private lastNotifiedHash: string | undefined;
  /** Whether the out-of-date notification is still on screen (shown and not yet answered or closed). */
  private noticeOpen = false;

  constructor(private readonly workspace: AcadusWorkspace) {}

  /** Whether a compile is running. */
  get isCompiling(): boolean {
    return this.compiling;
  }

  // --- Compile state ---------------------------------------------------------------------------------

  private stateFile(): string {
    return this.workspace.resolve(...STATE_PATH);
  }

  /** The recorded state, or `undefined` when the file is missing, malformed or lacks a key. */
  async loadState(): Promise<LatexState | undefined> {
    let text: string;
    try {
      text = await this.workspace.platform.fs.readText(this.stateFile());
    } catch {
      return undefined;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return undefined;
    }
    const parsed = safeParse(latexStateSchema, json);
    return parsed.ok ? parsed.value : undefined;
  }

  /**
   * Record that the PDF was compiled from the inputs with `hash`. The JSON is pretty printed as
   * kotlinx.serialization does it (four spaces, `"key": value`, no final newline), and the file is
   * replaced atomically.
   */
  async saveState(hash: string): Promise<void> {
    const state: LatexState = {
      compile_inputs_hash: hash,
      compiled_at_iso: new Date(this.workspace.platform.clock.now()).toISOString(),
      pdf_path: (await this.findPdfPath()) ?? '',
    };
    await this.workspace.platform.fs.writeFileAtomic(
      this.stateFile(),
      JSON.stringify(state, null, 4),
    );
  }

  /**
   * `sha256:` plus the SHA-256 over the bytes of every file in the root document's include closure, in
   * closure order, then the generated values file when it exists. Style files, figures and the `.bib` are
   * not part of it. `undefined` when there is no root document. Bytes come from disk, as a compile sees them.
   */
  async computeCompileInputsHash(): Promise<string | undefined> {
    const project = this.workspace.get(LaTeXProjectServiceKey);
    const root = await project.findRootDocument();
    if (root === undefined) return undefined;

    const { fs } = this.workspace.platform;
    const digest = createHash('sha256');
    for (const file of await project.resolveIncludedFiles(root, { fromDisk: true })) {
      digest.update(await fs.readFile(file).catch(() => new Uint8Array()));
    }
    const valuesFile = new LaTeXValuePropagator(this.workspace).generatedValuesFile();
    if (
      valuesFile !== undefined &&
      (await fs.stat(valuesFile).catch(() => undefined))?.type === 'file'
    ) {
      digest.update(await fs.readFile(valuesFile).catch(() => new Uint8Array()));
    }
    return `sha256:${digest.digest('hex')}`;
  }

  /** True when the recorded hash equals the current one. With no root document the PDF counts as current. */
  async isPdfCurrent(): Promise<boolean> {
    const current = await this.computeCompileInputsHash();
    if (current === undefined) return true;
    const state = await this.loadState();
    return state !== undefined && state.compile_inputs_hash === current;
  }

  /** The root document's PDF next to it, project-relative with `/` when inside the project, else absolute; `undefined` when it does not exist. */
  async findPdfPath(): Promise<string | undefined> {
    const pdf = await this.rootPdf();
    return pdf === undefined ? undefined : (this.workspace.relativeOf(pdf) ?? pdf);
  }

  /** Absolute path of the root document's PDF when it exists. */
  async rootPdf(): Promise<string | undefined> {
    const root = await this.workspace.get(LaTeXProjectServiceKey).findRootDocument();
    if (root === undefined) return undefined;
    const pdf = path.join(path.dirname(root), `${stripTexSuffix(path.basename(root))}.pdf`);
    const stat = await this.workspace.platform.fs.stat(pdf).catch(() => undefined);
    return stat === undefined ? undefined : pdf;
  }

  /** True when the root document has a PDF next to it, or when there is no LaTeX manuscript at all. */
  async hasCompiledPdf(): Promise<boolean> {
    const root = await this.workspace.get(LaTeXProjectServiceKey).findRootDocument();
    return root === undefined || (await this.rootPdf()) !== undefined;
  }

  // --- Compile ---------------------------------------------------------------------------------------

  /**
   * Compile the manuscript with the bookkeeping of an automatic compile: `compileStarted`, then the compile,
   * the state saved and `pdfStateChanged` on success, `compileFinished` either way (with the failure log
   * when it failed). One compile runs at a time per workspace folder; a second request while one runs
   * returns `{ busy: true }` and does nothing. This is what `Acadus: Compile Manuscript` and the MCP tool call.
   */
  async compile(operation: Operation = NO_OPERATION): Promise<CompileRun> {
    if (this.compiling) return { busy: true };
    this.compiling = true;
    try {
      return { busy: false, result: await this.compileAndRecord(operation) };
    } finally {
      this.compiling = false;
    }
  }

  private async compileAndRecord(operation: Operation): Promise<CompilationResult> {
    const { events, state, log } = this.workspace.platform;
    const root = await this.workspace.get(LaTeXProjectServiceKey).findRootDocument();
    events.emit('compileStarted', { rootFile: root ?? '' });

    let result: CompilationResult;
    try {
      result =
        root === undefined
          ? failedCompileResult('No root document found')
          : await this.workspace
              .get(LaTeXCompilationServiceKey)
              .compileFile(path.basename(root), path.dirname(root), operation);
    } catch (error) {
      log.warn(`LaTeX compile failed: ${error instanceof Error ? error.message : String(error)}`);
      result = failedCompileResult(
        `Compilation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const rootFile = result.rootFile ?? root ?? '';

    if (compileSucceeded(result)) {
      const hash = await this.computeCompileInputsHash();
      if (hash !== undefined) await this.saveState(hash);
      await state.update('acadus.onboarding.compiled', true);
      const pdf = await this.rootPdf();
      events.emit('pdfStateChanged');
      events.emit('compileFinished', { rootFile, success: true, pdfPath: pdf ?? null });
    } else {
      // A failed bibliography step still leaves a (citation-less) PDF. The compile state stays stale so
      // the next compile runs again.
      const pdf = pdfProduced(result) ? await this.rootPdf() : undefined;
      events.emit('compileFinished', {
        rootFile,
        success: false,
        pdfPath: pdf ?? null,
        log: formatFailureLog(result),
      });
    }
    return result;
  }

  // --- Triggers --------------------------------------------------------------------------------------

  /** Called after propagation wrote the values file. */
  async onValuesWritten(): Promise<void> {
    await this.checkAndAct();
  }

  /** Called when a compile input (a `.tex` or `.sty` file) changed. */
  async onInputChanged(): Promise<void> {
    await this.checkAndAct();
  }

  /**
   * What the PDF sync mode asks for when the compile inputs differ from the recorded state: `off` does
   * nothing; `notify` shows one notification per distinct hash with the actions `Compile now` and
   * `Always compile automatically`, and none while the previous one is still open (one regeneration writes
   * the values file several times, and the open notification already says the PDF is out of date); `auto`
   * compiles at once.
   */
  async checkAndAct(): Promise<void> {
    const { settings, prompts } = this.workspace.platform;
    const mode = settings.get('acadus.latex.pdfSync');
    if (mode === 'off') return;

    const currentHash = await this.computeCompileInputsHash();
    if (currentHash === undefined) return;
    const state = await this.loadState();
    if (state !== undefined && state.compile_inputs_hash === currentHash) return;

    if (mode === 'auto') {
      await this.compileInBackground();
      return;
    }
    if (this.lastNotifiedHash === currentHash || this.noticeOpen) return;
    this.lastNotifiedHash = currentHash;
    this.noticeOpen = true;
    void prompts
      .notify({
        level: 'info',
        message: 'Manuscript PDF is out of date with propagated values',
        detail: 'Run LaTeX to get the updated numbers in the PDF.',
        actions: [
          { id: 'compile', label: 'Compile now' },
          { id: 'auto', label: 'Always compile automatically' },
        ],
      })
      .then(async (answer) => {
        this.noticeOpen = false;
        if (answer === 'auto') await settings.update('acadus.latex.pdfSync', 'auto', 'workspace');
        if (answer === 'compile' || answer === 'auto') await this.compileInBackground();
      })
      .catch((error: unknown) => {
        this.noticeOpen = false;
        this.workspace.platform.log.warn(
          `PDF sync action failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }

  /** Compile under a progress display unless a compile is already running. */
  async compileInBackground(): Promise<void> {
    if (this.compiling) return;
    await this.workspace.platform.prompts.withProgress(
      { title: 'Compiling LaTeX manuscript…', cancellable: false },
      (operation) => this.compile(operation),
    );
  }

  /** Compile when the root document has no PDF next to it. */
  async compileIfPdfMissing(): Promise<void> {
    if (!(await this.hasCompiledPdf())) await this.compileInBackground();
  }
}

export const LaTeXPdfSyncServiceKey = serviceKey<LaTeXPdfSyncService>('acadus.latex.pdfSync');
