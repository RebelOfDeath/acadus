import path from 'node:path';
import type { AcadusWorkspace } from '../contracts';
import { resolveSettings } from '../contracts';
import type { BindingParseResult, BindingProblem } from '../model/problems';
import type { Binding } from '../model/provenance';
import type { BindingParser, TextRange } from './BindingParser';
import { unescapeFromLaTeX } from './escaping';
import { parseGeneratedValuesContent } from './generatedValues';
import { projectRelative, resolveRelative } from './paths';
import { TexFilesKey } from './TexFiles';

/**
 * Parses LaTeX files for Acadus bindings with regular expressions.
 *
 * Figure binding (two styles):
 *
 * ```latex
 * % acadus:figure id=fig_loss
 * \includegraphics{figures/loss.pdf}
 *
 * \includegraphics[width=0.8\textwidth,acadus=fig_loss]{figures/loss.pdf}
 * ```
 *
 * Value binding: `\acadusvalue{acc}`.
 *
 * The generated values file is read to fill `renderedText` of value bindings when it exists.
 * Kotlin: `engine/latex/LaTeXBindingParser`.
 */

const FIGURE_COMMENT = /%\s*acadus:figure\s+id=([A-Za-z0-9_]+)/g;
// Slides may say on which steps an image shows: `\includegraphics<2->`.
const INCLUDEGRAPHICS_WITH_OPTS = /\\includegraphics\s*(?:<[^<>]*>\s*)?\[([^\]]*)\]\s*\{([^}]+)\}/g;
const INCLUDEGRAPHICS_NO_OPTS = /\\includegraphics\s*(?:<[^<>]*>\s*)?\{([^}]+)\}/g;
const ACADUS_OPT_KEY = /acadus\s*=\s*([A-Za-z0-9_]+)/;
const VALUE_MACRO = /\\acadusvalue\s*\{([A-Za-z0-9_]+)\}/g;
const VERBATIM_ENV = /\\begin\{(verbatim|lstlisting|minted)\}.*?\\end\{\1\}/gs;

/** A passage of a text with its offsets. Kotlin: `SentenceSpan`. */
export interface SentenceSpan {
  text: string;
  startOffset: number;
  endOffset: number;
}

/** The text with every verbatim, lstlisting and minted environment replaced by spaces of the same length. */
export function stripVerbatimRegions(content: string): string {
  return content.replace(VERBATIM_ENV, (match) => ' '.repeat(match.length));
}

/** The first match of `pattern` at or after `from`, with absolute indices. */
function findFrom(pattern: RegExp, text: string, from: number): RegExpExecArray | null {
  const regex = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
  regex.lastIndex = from;
  return regex.exec(text);
}

/**
 * The bindings in LaTeX text. `manuscriptPath` is the project-relative path stored in each binding.
 * Offsets refer to `content`.
 */
export function parseLatexBindings(content: string, manuscriptPath: string): Binding[] {
  const cleaned = stripVerbatimRegions(content);
  const bindings: Binding[] = [];
  parseFigureCommentBindings(cleaned, manuscriptPath, bindings);
  parseFigureOptArgBindings(cleaned, manuscriptPath, bindings);
  parseValueMacros(cleaned, manuscriptPath, bindings);
  return bindings;
}

function parseFigureCommentBindings(
  content: string,
  manuscriptPath: string,
  bindings: Binding[],
): void {
  for (const comment of content.matchAll(FIGURE_COMMENT)) {
    const artifactId = comment[1] as string;
    const afterComment = comment.index + comment[0].length;
    // FIXED (L1): the Kotlin lookup tries the option-less form first and only then the form with options,
    // so a comment followed by `\includegraphics[...]{a.pdf}` lost its binding when any option-less
    // `\includegraphics{...}` came later in the file. The nearest of the two forms is the one that counts.
    const plain = findFrom(INCLUDEGRAPHICS_NO_OPTS, content, afterComment);
    const withOptions = findFrom(INCLUDEGRAPHICS_WITH_OPTS, content, afterComment);
    const graphics =
      plain && withOptions
        ? plain.index <= withOptions.index
          ? plain
          : withOptions
        : (plain ?? withOptions);
    if (!graphics) continue;

    const gap = content.slice(afterComment, graphics.index);
    if (gap.replace(/\s/g, '').length > 0) continue;

    bindings.push({
      artifactId,
      manuscriptPath,
      startOffset: comment.index,
      endOffset: graphics.index + graphics[0].length,
      kind: 'figure',
    });
  }
}

function parseFigureOptArgBindings(
  content: string,
  manuscriptPath: string,
  bindings: Binding[],
): void {
  const alreadyBound = new Set(bindings.map((b) => b.artifactId));
  for (const match of content.matchAll(INCLUDEGRAPHICS_WITH_OPTS)) {
    const key = ACADUS_OPT_KEY.exec(match[1] as string);
    if (!key) continue;
    const artifactId = key[1] as string;
    if (alreadyBound.has(artifactId)) continue;
    bindings.push({
      artifactId,
      manuscriptPath,
      startOffset: match.index,
      endOffset: match.index + match[0].length,
      kind: 'figure',
    });
  }
}

function parseValueMacros(content: string, manuscriptPath: string, bindings: Binding[]): void {
  for (const match of content.matchAll(VALUE_MACRO)) {
    bindings.push({
      artifactId: match[1] as string,
      manuscriptPath,
      startOffset: match.index,
      endOffset: match.index + match[0].length,
      kind: 'value',
      renderedText: null,
    });
  }
}

/** Every distinct `\acadusvalue{id}` id in `content`, in order of appearance. */
export function valueMacroIdsIn(content: string): string[] {
  const ids: string[] = [];
  for (const match of content.matchAll(VALUE_MACRO)) {
    const id = match[1] as string;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** A blank line: a line break, then only spaces, tabs and carriage returns, then another line break. */
const PARAGRAPH_BREAK = /\r?\n[ \t]*\r?\n/g;

/**
 * Best-effort paragraph boundaries around a macro span, so a changed value can be handed to an AI rewrite
 * together with all the prose that references it. A blank line is the only boundary: it does not
 * special-case `\begin` and `\end` lines that no blank line separates.
 *
 * Differs from Kotlin, which recognised only an exact `\n\n`: a line holding only spaces or tabs, and a
 * CRLF line break, also end a paragraph (MAN-07). Returns `undefined` for offsets outside the
 * text and for an empty span.
 */
export function paragraphAround(
  content: string,
  macroStart: number,
  macroEnd: number,
): SentenceSpan | undefined {
  if (macroStart < 0 || macroEnd > content.length || macroStart >= macroEnd) return undefined;

  let start = 0;
  for (const boundary of content.slice(0, macroStart).matchAll(PARAGRAPH_BREAK)) {
    start = boundary.index + boundary[0].length;
  }
  while (start < macroStart && /\s/.test(content.charAt(start))) start++;

  let end = content.length;
  const following = findFrom(PARAGRAPH_BREAK, content, macroEnd);
  if (following) end = following.index;

  if (end <= start) return undefined;
  return { text: content.slice(start, end), startOffset: start, endOffset: end };
}

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Reads at most this many files at once, so a large manuscript does not open hundreds of files together. */
const READ_CONCURRENCY = 8;

export class LaTeXBindingParser implements BindingParser {
  constructor(private readonly workspace: AcadusWorkspace) {}

  /** A parser when the project has a `.tex` file, else `undefined`. Kotlin: `createIfAvailable`. */
  static async createIfAvailable(
    workspace: AcadusWorkspace,
  ): Promise<LaTeXBindingParser | undefined> {
    const files = await workspace.get(TexFilesKey).all();
    return files.length > 0 ? new LaTeXBindingParser(workspace) : undefined;
  }

  acceptsFile(file: string): boolean {
    return path.extname(file).toLowerCase() === '.tex';
  }

  async parseFile(file: string): Promise<BindingParseResult> {
    let content: string;
    try {
      content = await this.workspace.platform.documents.readText(file);
    } catch (error) {
      return {
        bindings: [],
        problems: [{ message: `Failed to read: ${failureMessage(error)}`, file, offset: 0 }],
      };
    }
    return {
      bindings: this.parseContent(content, projectRelative(this.workspace, file)),
      problems: [],
    };
  }

  async parseAll(): Promise<BindingParseResult> {
    const files = await this.workspace.get(TexFilesKey).all();
    const results: BindingParseResult[] = new Array<BindingParseResult>(files.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let index = next++; index < files.length; index = next++) {
        results[index] = await this.parseFile(files[index] as string);
      }
    };
    await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, files.length) }, worker));

    const bindings: Binding[] = [];
    const problems: BindingProblem[] = [];
    for (const result of results) {
      bindings.push(...result.bindings);
      problems.push(...result.problems);
    }

    const generated = await this.readGeneratedValues();
    return {
      bindings: bindings.map((binding) => {
        if (binding.kind !== 'value') return binding;
        if (binding.renderedText !== null && binding.renderedText !== undefined) return binding;
        const latexValue = generated.get(binding.artifactId);
        return latexValue === undefined
          ? binding
          : { ...binding, renderedText: unescapeFromLaTeX(latexValue) };
      }),
      problems,
    };
  }

  rangeFor(binding: Binding): TextRange | undefined {
    return binding.startOffset >= 0 && binding.endOffset > binding.startOffset
      ? { start: binding.startOffset, end: binding.endOffset }
      : undefined;
  }

  /** The bindings in `content`; see {@link parseLatexBindings}. */
  parseContent(content: string, manuscriptPath: string): Binding[] {
    return parseLatexBindings(content, manuscriptPath);
  }

  /** The paragraph around a binding's macro, read from the file as the editor shows it. */
  async paragraphAround(file: string, binding: Binding): Promise<SentenceSpan | undefined> {
    let content: string;
    try {
      content = await this.workspace.platform.documents.readText(file);
    } catch {
      return undefined;
    }
    return paragraphAround(content, binding.startOffset, binding.endOffset);
  }

  valueMacroIdsIn(content: string): string[] {
    return valueMacroIdsIn(content);
  }

  /** `id` to LaTeX-escaped value from the generated values file; empty when the file is missing. */
  private async readGeneratedValues(): Promise<Map<string, string>> {
    const valuesPath = resolveSettings((key) =>
      this.workspace.platform.settings.get(key),
    ).generatedValuesPath;
    const file = resolveRelative(this.workspace.root, valuesPath);
    if (file === undefined) return new Map();
    try {
      return parseGeneratedValuesContent(await this.workspace.platform.documents.readText(file));
    } catch {
      return new Map();
    }
  }

  /** Same as {@link parseGeneratedValuesContent}, as a method for callers that hold a parser. */
  parseGeneratedValuesContent(content: string): Map<string, string> {
    return parseGeneratedValuesContent(content);
  }
}
