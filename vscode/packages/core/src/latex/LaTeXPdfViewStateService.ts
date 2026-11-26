import { serviceKey } from '../contracts';

/** A scroll position in a PDF: the page and the offset from its top, in PDF points. */
export interface ScrollTarget {
  page: number;
  yPt: number;
}

/**
 * Remembers the last viewed page and position of each compiled manuscript PDF, keyed by its absolute path.
 * A multi-file LaTeX project opens a preview per `.tex` file, each of which would reset to page one on
 * creation; every preview that resolves to the same root PDF picks up where the logical view last was.
 * Kept in memory only, per workspace folder, as in Kotlin (`LaTeXPdfViewStateService`).
 */
export class LaTeXPdfViewStateService {
  private readonly lastKnownByPdf = new Map<string, ScrollTarget>();

  record(pdfAbsolutePath: string, page: number, yPt: number): void {
    this.lastKnownByPdf.set(pdfAbsolutePath, { page, yPt });
  }

  lastKnown(pdfAbsolutePath: string): ScrollTarget | undefined {
    return this.lastKnownByPdf.get(pdfAbsolutePath);
  }
}

export const LaTeXPdfViewStateServiceKey = serviceKey<LaTeXPdfViewStateService>(
  'acadus.latex.pdfViewState',
);
