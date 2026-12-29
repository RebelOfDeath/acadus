import { type Deck, type Measurements, markSource, parseDeck, parseMarks } from '@acadus/slides';
import type { AcadusWorkspace, CancellationToken } from '../contracts';
import type { TexFailure } from '../latex/TexRun';
import { TikzContextServiceKey } from '../tikz/TikzContextService';
import {
  type CompiledSlides,
  type SlideCompileScope,
  SlideCompileServiceKey,
} from './SlideCompileService';

/** A deck of slides as it is in the editor, with the preamble of the file that inputs it. */
export interface OpenDeck {
  /** Absolute path. */
  readonly file: string;
  readonly source: string;
  readonly deck: Deck;
  /** Absent when the document has its own preamble. */
  readonly preamble?: string;
}

export async function openDeck(
  workspace: AcadusWorkspace,
  file: string,
  source?: string,
): Promise<OpenDeck> {
  const text = source ?? (await workspace.platform.documents.readText(file));
  const context = await workspace.get(TikzContextServiceKey).contextFor(file, text);
  const options = context.ownPreamble ? {} : { preamble: context.preamble };
  return { file, source: text, deck: parseDeck(text, options), ...options };
}

export interface MeasuredDeck {
  /** Absent when TeX made no page. */
  pages?: CompiledSlides & { measurements: Measurements };
  failure?: TexFailure;
}

/** Compiles a marked copy of a deck, or of one slide, and reads where everything is. */
export async function compileDeck(
  workspace: AcadusWorkspace,
  open: OpenDeck,
  options: {
    scope: SlideCompileScope;
    lane?: string;
    slide?: number;
    show?: 'all' | 'theme' | 'elements';
  },
  token?: CancellationToken,
): Promise<MeasuredDeck> {
  const { scope, lane, slide, show } = options;
  const marked = markSource(open.source, open.deck, {
    ...(slide === undefined ? {} : { slide }),
    ...(show === undefined ? {} : { show }),
    ...(open.preamble === undefined ? {} : { preamble: open.preamble }),
  });
  const result = await workspace
    .get(SlideCompileServiceKey)
    .compile(
      { file: open.file, source: open.source, marked, scope, ...(lane ? { lane } : {}) },
      token,
    );
  const compiled = result.ok ? result : result.partial;
  return {
    ...(compiled
      ? { pages: { ...compiled, measurements: parseMarks(compiled.marks, open.deck) } }
      : {}),
    ...(result.ok ? {} : { failure: result }),
  };
}
