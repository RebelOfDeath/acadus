import { serviceKey } from '../contracts/workspace';
import type { BindingParseResult } from '../model/problems';
import type { CancellationToken } from '../contracts/cancellation';

/**
 * Where the graph gets the bindings (the places a manuscript uses an artifact). Kotlin: the
 * `BindingParser`s that `ProvenanceGraphService.bindingParsers()` collects, of which the LaTeX one is the
 * only one that exists.
 *
 * The LaTeX engine (workstream C3) implements this: its `LaTeXBindingParserKey` has the same id as {@link BindingSourceKey}. Until it
 * does, a rebuild finds no bindings. The source reads manuscripts through `Documents`, so unsaved text
 * counts, and it fills `renderedText` of value bindings from the generated values file.
 *
 * This seam is not in `contracts/` because the lead's contracts have no entry for it yet; the lead can move
 * it there without changing either side.
 */
export interface BindingSource {
  /** Every binding of the project and the problems met while reading it. Stops early when `token` is cancelled. */
  parseAll(token?: CancellationToken): Promise<BindingParseResult>;
}

/**
 * The id is the one workstream C3 declares for its binding parser (`LaTeXBindingParserKey` in `latex/BindingParser.ts`,
 * whose `parseAll()` fits this interface), so the LaTeX engine's registration answers this key with no adapter.
 */
export const BindingSourceKey = serviceKey<BindingSource>('acadus.latex.bindingParser');
