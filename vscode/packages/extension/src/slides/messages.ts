/** Messages of the page, checked. Everything from it is untrusted. No `vscode` import. */
import { normalizeEol } from '@acadus/core';
import type { MarkedSource, PptxReport } from '@acadus/slides';
import type { SlideEditorSettings } from '@acadus/webview-ui/slides/protocol';
import type { Replacement } from '../page/session';

/** The largest file that the page may have written: an exported deck or a presentation. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

const MAX_CHANGES = 5000;
const MAX_NAME = 200;
const EXTENSIONS = ['pptx', 'pdf'] as const;
const LANE = /^[\w .:-]{0,64}$/;
const SCOPES = ['slide', 'deck', 'layer'] as const;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/** The changes of an edit, with `\n` as the only line ending. The ranges are checked where they are applied. */
export function changesOf(params: unknown): Replacement[] | undefined {
  const { changes } = record(params);
  if (!Array.isArray(changes) || changes.length > MAX_CHANGES) return undefined;
  const read = changes.map((change: unknown) => {
    const { range, text } = record(change);
    return { range: range as Replacement['range'], text: text as string };
  });
  return read.every(({ text }) => typeof text === 'string')
    ? read.map(({ range, text }) => ({ range, text: normalizeEol(text) }))
    : undefined;
}

export interface CompileRequest {
  source: MarkedSource;
  scope: (typeof SCOPES)[number];
  /** Compiles of one scope in different lanes run side by side. */
  lane: string;
}

export function compileOf(params: unknown): CompileRequest | undefined {
  const { source, scope, lane = '' } = record(params);
  const { preamble, body } = record(source);
  const known = SCOPES.find((s) => s === scope);
  if (!known || typeof preamble !== 'string' || typeof body !== 'string') return undefined;
  if (typeof lane !== 'string' || !LANE.test(lane)) return undefined;
  return { source: { preamble, body }, scope: known, lane };
}

/** A plain file name with `extension`, from a name of the page. */
export function exportName(name: string, extension: string): string {
  const plain = [...(name.split(/[\\/]/).pop() ?? '')]
    .filter((c) => c >= ' ' && !':*?"<>|'.includes(c))
    .join('')
    .trim()
    .replace(/^\.+/, '');
  const stem = plain.toLowerCase().endsWith(`.${extension}`)
    ? plain.slice(0, -extension.length - 1)
    : plain;
  return `${stem.slice(0, MAX_NAME).trim() || 'slides'}.${extension}`;
}

export function fileOf(
  params: unknown,
): { name: string; extension: (typeof EXTENSIONS)[number]; data: Uint8Array } | undefined {
  const { suggestedName, extension, dataBase64 } = record(params);
  const known = EXTENSIONS.find((e) => e === extension);
  if (!known || typeof suggestedName !== 'string' || typeof dataBase64 !== 'string')
    return undefined;
  if (dataBase64.length > (MAX_FILE_BYTES * 4) / 3 + 4) return undefined;
  const data = Buffer.from(dataBase64, 'base64');
  return data.length > 0
    ? { name: exportName(suggestedName, known), extension: known, data }
    : undefined;
}

export function settingsOf(value: unknown): Partial<SlideEditorSettings> {
  const given = record(value);
  return Object.fromEntries(
    (['snap', 'grid', 'notes'] as const)
      .filter((key) => typeof given[key] === 'boolean')
      .map((key) => [key, given[key]]),
  );
}

export const slideOf = (value: unknown): number | undefined =>
  Number.isInteger(value) && (value as number) >= 0 ? (value as number) : undefined;

/** One line about an export, for the log. */
export function exportSummary(report: unknown): string {
  const { slides, pictures, warnings } = record(report) as Partial<PptxReport>;
  const count = (list: unknown): number => (Array.isArray(list) ? list.length : 0);
  return `${Number(slides) || 0} slides exported to PowerPoint, ${count(pictures)} parts as pictures, ${count(warnings)} warnings.`;
}
