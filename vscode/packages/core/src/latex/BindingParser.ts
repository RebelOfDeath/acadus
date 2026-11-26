import type { Binding } from '../model/provenance';
import type { BindingParseResult } from '../model/problems';
import { serviceKey } from '../contracts';

/** A half-open range of UTF-16 offsets in a file's text, as the Kotlin `TextRange`. */
export interface TextRange {
  start: number;
  end: number;
}

/**
 * Finds bindings between the manuscript and the manifest's artifacts. Kotlin: `engine/BindingParser`.
 * Paths are absolute and native. Offsets in the bindings refer to the text `Documents.readText` returns
 * (line endings normalised to `\n`), so unsaved editor changes count.
 */
export interface BindingParser {
  parseFile(file: string): Promise<BindingParseResult>;
  /** Every binding of every manuscript file, with the rendered text of value bindings filled in. */
  parseAll(): Promise<BindingParseResult>;
  /** The span of the binding in its file, or `undefined` when the binding has no valid span. */
  rangeFor(binding: Binding): TextRange | undefined;
  acceptsFile(file: string): boolean;
}

/**
 * The LaTeX binding parser of a workspace. The provenance graph (C2) reads bindings through it. The key is
 * declared here with the interface so a consumer imports no implementation.
 */
export const LaTeXBindingParserKey = serviceKey<BindingParser>('acadus.latex.bindingParser');
