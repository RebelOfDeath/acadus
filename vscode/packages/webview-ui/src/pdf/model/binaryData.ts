/**
 * pdf.js 6 loads three kinds of binary data through one factory: wasm decoders (JBIG2, JPEG 2000, ICC), character
 * maps and the standard font files. Acadus ships the wasm files only (decision L18: LaTeX output embeds its
 * fonts), so a request for the other two means the document needs data that is not there. The factory reports it,
 * so the viewer can say so, and fails the request the way pdf.js expects: the worker then falls back to a system font.
 */
export type MissingKind = 'cMapUrl' | 'standardFontDataUrl';

export interface BinaryDataFactoryOptions {
  wasmUrl?: string | null;
}

export type BinaryFetch = (url: string) => Promise<Uint8Array>;

export function makeBinaryDataFactory(
  onMissing: (kind: MissingKind, filename: string) => void,
  fetchBytes: BinaryFetch,
): new (options: BinaryDataFactoryOptions) => {
  fetch(request: { kind: string; filename: string }): Promise<Uint8Array>;
} {
  return class AcadusBinaryDataFactory {
    private readonly wasmUrl: string | null;
    constructor(options: BinaryDataFactoryOptions) {
      this.wasmUrl = options.wasmUrl ?? null;
    }
    async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
      if (kind === 'wasmUrl') {
        if (!this.wasmUrl) throw new Error('Ensure that the `wasmUrl` API parameter is provided.');
        return fetchBytes(`${this.wasmUrl}${filename}`);
      }
      if (kind === 'cMapUrl' || kind === 'standardFontDataUrl') {
        onMissing(kind, filename);
        throw new Error(
          `Acadus does not include ${kind === 'cMapUrl' ? 'character map' : 'standard font'} data (${filename}).`,
        );
      }
      throw new Error(`Unknown binary data kind: ${kind}`);
    }
  };
}
