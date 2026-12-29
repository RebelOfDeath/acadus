import type { Slide } from '../engine';

/** The notes of a slide as LaTeX, one paragraph for each `\note`. */
export const notesOf = (source: string, slide: Slide): string =>
  slide.notes
    .map((note) => source.slice(note.textRange.from, note.textRange.to).trim())
    .filter((text) => text !== '')
    .join('\n\n');
