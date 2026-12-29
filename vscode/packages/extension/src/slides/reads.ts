/** Which files on disk matter to a deck. No `vscode` import. */
import path from 'node:path';

export interface DeckFiles {
  /** Absolute path of the deck. */
  readonly file: string;
  /** The folder TeX runs in. */
  readonly rootDir: string;
  /** The deck, its preamble and what that inputs. */
  readonly text: string;
}

const stemOf = (file: string): string => path.basename(file).replace(/\.[^.]*$/, '');

/** The name without extension by which TeX sources name a file: `focus` for `beamerthemefocus.sty`. */
const nameOf = (file: string): string =>
  stemOf(file).replace(/^beamer(?:color|font|inner|outer)?theme(?=.)/, '');

const WORD = /[\p{L}\p{N}]/u;

/** Whether `name` stands in `text` as a whole: `a.png` is not named by the word `talk`. */
function names(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1))
    if (!WORD.test(text[at - 1] ?? '') && !WORD.test(text[at + name.length] ?? '')) return true;
  return false;
}

/**
 * Whether a change of `changed` may change how the deck looks. TeX writes files beside its sources too, so a PDF that
 * the deck does not name does not count, and neither does the PDF of the deck itself.
 */
export function deckReads(deck: DeckFiles, changed: string): boolean {
  const isPdf = /\.pdf$/i.test(changed);
  if (isPdf && stemOf(changed) === stemOf(deck.file)) return false;
  if (names(deck.text, nameOf(changed))) return true;
  if (isPdf) return false;
  const relative = path.relative(deck.rootDir, changed);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return false;
  // An image or a style that only a theme names. Folders with a dot hold the files of tools.
  return (
    /\.(png|jpe?g|eps|svg|sty|cls)$/i.test(changed) &&
    !relative.split(path.sep).some((part) => part.startsWith('.'))
  );
}
