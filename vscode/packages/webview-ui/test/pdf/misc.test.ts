import { describe, expect, it, vi } from 'vitest';
import { makeBinaryDataFactory } from '../../src/pdf/model/binaryData';
import { needsExternalData } from '../../src/pdf/model/errors';

describe('document data that Acadus does not ship (decision L18)', () => {
  it('recognises the errors pdf.js raises for missing character maps and standard fonts', () => {
    expect(
      needsExternalData(
        new Error(
          'The CMap "baseUrl" parameter must be specified, ensure that the "cMapUrl" and "cMapPacked" API parameters are provided.',
        ),
      ),
    ).toBe(true);
    expect(needsExternalData(new Error('Unable to load CMap at: undefined'))).toBe(true);
    expect(
      needsExternalData(
        new Error('Ensure that the `standardFontDataUrl` API parameter is provided.'),
      ),
    ).toBe(true);
    expect(needsExternalData(new Error('Unable to load font data at: x'))).toBe(true);
    expect(needsExternalData(new Error('Invalid PDF structure.'))).toBe(false);
    expect(needsExternalData('plain string cmap')).toBe(true);
    expect(needsExternalData(undefined)).toBe(false);
  });

  it('serves wasm files and refuses character maps and fonts, reporting them', async () => {
    const fetchBytes = vi.fn((url: string) => Promise.resolve(new TextEncoder().encode(url)));
    const missing = vi.fn();
    const Factory = makeBinaryDataFactory(missing, fetchBytes);
    const f = new Factory({ wasmUrl: 'https://r/wasm/' });
    expect(
      new TextDecoder().decode(await f.fetch({ kind: 'wasmUrl', filename: 'jbig2.wasm' })),
    ).toBe('https://r/wasm/jbig2.wasm');
    await expect(f.fetch({ kind: 'cMapUrl', filename: 'Adobe-Japan1-UCS2' })).rejects.toThrow(
      /character map/,
    );
    await expect(
      f.fetch({ kind: 'standardFontDataUrl', filename: 'FoxitFixed.pfb' }),
    ).rejects.toThrow(/standard font/);
    expect(missing).toHaveBeenCalledWith('cMapUrl', 'Adobe-Japan1-UCS2');
    expect(missing).toHaveBeenCalledWith('standardFontDataUrl', 'FoxitFixed.pfb');
    expect(fetchBytes).toHaveBeenCalledTimes(1);
  });

  it('fails clearly for an unknown kind and a missing wasm url', async () => {
    const Factory = makeBinaryDataFactory(vi.fn(), () => Promise.resolve(new Uint8Array()));
    await expect(new Factory({}).fetch({ kind: 'wasmUrl', filename: 'a.wasm' })).rejects.toThrow(
      /wasmUrl/,
    );
    await expect(
      new Factory({ wasmUrl: 'x/' }).fetch({ kind: 'other', filename: 'a' }),
    ).rejects.toThrow(/Unknown/);
  });
});
