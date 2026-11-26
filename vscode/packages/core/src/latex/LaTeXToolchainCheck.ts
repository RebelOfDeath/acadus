import type { ProcessResult, ProcessRunner } from '../contracts';
import { diagnoseBibliography, LIPO_EXPLANATION } from './LaTeXBibliographyBackend';
import type { BiberThinCopy } from './BiberThinCopy';

export type LaTeXEngine = 'latexmk' | 'pdflatex' | 'xelatex' | 'lualatex';

export interface ToolchainResult {
  readonly found: boolean;
  readonly detail: string;
}

const ENGINE_VERSION_TIMEOUT_MS = 5_000;
const BACKEND_VERSION_TIMEOUT_MS = 30_000;

/** The program name for an engine. Kotlin: `LaTeXToolchainCheck.executableName`. */
export function engineExecutable(engine: LaTeXEngine): string {
  return engine;
}

function firstNonBlank(text: string): string | undefined {
  return text.split(/\r\n|\r|\n/).find((line) => line.trim().length > 0);
}

function started(result: ProcessResult): boolean {
  return result.startError === undefined;
}

/**
 * Checks whether the selected LaTeX engine is runnable on this machine, and points at the distribution to
 * install when it is not. Acadus does not run an installer: a LaTeX distribution is a multi-hundred-megabyte,
 * platform-specific install that may need elevated privileges, so this hands off to the official page.
 * Kotlin: `LaTeXToolchainCheck`.
 */
export class LaTeXToolchainCheck {
  constructor(private readonly runner: ProcessRunner) {}

  /** Runs `<exe> --version` (5 s). Found with the first non-blank output line, or not found with the reason. */
  async validate(engine: LaTeXEngine): Promise<ToolchainResult> {
    const executable = engineExecutable(engine);
    const result = await this.runner.run({
      argv: [executable, '--version'],
      timeoutMs: ENGINE_VERSION_TIMEOUT_MS,
    });
    if (!started(result)) return { found: false, detail: `${executable} not found on PATH` };
    const line = firstNonBlank(result.stdout) ?? firstNonBlank(result.stderr);
    return line === undefined
      ? { found: false, detail: `${executable} did not respond` }
      : { found: true, detail: line.trim() };
  }

  /**
   * Whether the bibliography backend `tool` (`biber` or `bibtex`) runs. A missing tool only matters for
   * projects that use it, so the detail says so. For a universal macOS biber that cannot unpack itself this
   * makes or reuses the thin copy that latexmk compiles use, and reports found when that copy runs.
   */
  async validateBibliographyBackend(
    tool: string,
    pathValue: string | undefined,
    thinCopy: BiberThinCopy,
  ): Promise<ToolchainResult> {
    const result = await this.runner.run({
      argv: [tool, '--version'],
      timeoutMs: BACKEND_VERSION_TIMEOUT_MS,
    });
    if (!started(result)) {
      const usedBy =
        tool === 'biber' ? 'biblatex with backend=biber' : '\\bibliography with BibTeX';
      return {
        found: false,
        detail: `${tool} not found on PATH; only projects using ${usedBy} need it`,
      };
    }
    const text = `${result.stdout}\n${result.stderr}`;
    const diagnosis = diagnoseBibliography(text, null);
    if (tool === 'biber' && diagnosis?.lipoSelfExtraction) {
      const outcome = await thinCopy.prepare(pathValue);
      return outcome.kind === 'ready'
        ? {
            found: true,
            detail:
              `biber cannot start on its own (${LIPO_EXPLANATION}) ` +
              `Acadus compiles with latexmk using the thin copy at ${outcome.dir}/biber.`,
          }
        : {
            found: false,
            detail: `biber cannot start. ${LIPO_EXPLANATION} Acadus could not work around it: ${outcome.reason}.`,
          };
    }
    const line = text
      .split(/\r\n|\r|\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (result.exitCode === 0 && line !== undefined) return { found: true, detail: line };
    if (line !== undefined) return { found: false, detail: `${tool} --version failed: ${line}` };
    return { found: false, detail: `${tool} did not respond` };
  }

  /**
   * `<engine>:<first version line | unavailable>`, 5 s timeout. Kotlin took the first line of an empty
   * output as the empty string, which this keeps.
   */
  async resolveToolchainSignature(engine: LaTeXEngine): Promise<string> {
    const result = await this.runner.run({
      argv: [engineExecutable(engine), '--version'],
      timeoutMs: ENGINE_VERSION_TIMEOUT_MS,
    });
    const version =
      started(result) && result.exitCode === 0
        ? (result.stdout.split(/\r\n|\r|\n/)[0] ?? '').trim()
        : 'unavailable';
    return `${engine}:${version}`;
  }
}

/** The official installer page for the platform. All four engines ship together in one distribution. */
export function latexInstallUrl(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return 'https://tug.org/mactex/';
  if (platform === 'win32') return 'https://miktex.org/download';
  return 'https://tug.org/texlive/';
}
