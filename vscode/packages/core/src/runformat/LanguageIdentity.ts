import type { JsonObject, JsonValue } from '../model/json';

/**
 * The environment identity of producers of the `r`, `julia`, `matlab`, `octave` and `stata` kinds and of `command`
 * producers with a `toolchain`, as acadus-exp records it for a bare environment (`acadus_exp.languages` and
 * `acadus_exp.runs.identity_record`). The text rules are Python's (`str.split()`, `str.splitlines()`, `sorted`), so
 * they are written out here; the shared cases in `fixtures/acadus-exp-identity/cases.json` hold both to the same strings.
 * Kotlin: `LanguageIdentity` in `engine/LanguageIdentity.kt`.
 */

/** The run kinds besides `python` that read a script. */
export type LanguageKind = 'r' | 'julia' | 'matlab' | 'octave' | 'stata';

export interface LanguageSpec {
  readonly kind: LanguageKind;
  /** What the details name when the version cannot be read. */
  readonly label: string;
  /** The executable probed when the run block names none. */
  readonly interpreter: string;
  /** Appended to the interpreter; `undefined` when the language is not probed (Stata). */
  readonly versionArgs: readonly string[] | undefined;
  /** Group 1 is the version. `undefined`: the last non-empty line of standard output. */
  readonly versionPattern: RegExp | undefined;
  /** The first one that exists at the project root is hashed into `lock=`. */
  readonly lockFiles: readonly string[];
  readonly timeoutMs: number;
}

const PROBE_TIMEOUT_MS = 300_000;
/** MATLAB starts its desktop runtime for every call. */
const SLOW_PROBE_TIMEOUT_MS = 900_000;

/** Python's `str.isspace` set, which `\s` and `trim` of JavaScript only roughly match. */
const WS =
  '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
/** `\bversion\s+(\d+(?:\.\d+)+\S*)` of Python's `re`, with its Unicode word boundary, digits and whitespace. */
const VERSION_WORD = new RegExp(
  `(?<![\\p{L}\\p{N}_])version[${WS}]+(\\p{Nd}+(?:\\.\\p{Nd}+)+[^${WS}]*)`,
  'u',
);

export const LANGUAGES: Readonly<Record<LanguageKind, LanguageSpec>> = {
  r: {
    kind: 'r',
    label: 'R',
    interpreter: 'Rscript',
    versionArgs: ['--version'],
    versionPattern: VERSION_WORD,
    lockFiles: ['renv.lock'],
    timeoutMs: PROBE_TIMEOUT_MS,
  },
  julia: {
    kind: 'julia',
    label: 'Julia',
    interpreter: 'julia',
    versionArgs: ['--version'],
    versionPattern: VERSION_WORD,
    lockFiles: ['Manifest.toml', 'JuliaManifest.toml'],
    timeoutMs: PROBE_TIMEOUT_MS,
  },
  matlab: {
    kind: 'matlab',
    label: 'MATLAB',
    interpreter: 'matlab',
    versionArgs: ['-batch', 'disp(version)'],
    versionPattern: undefined,
    lockFiles: [],
    timeoutMs: SLOW_PROBE_TIMEOUT_MS,
  },
  octave: {
    kind: 'octave',
    label: 'Octave',
    interpreter: 'octave',
    versionArgs: ['--version'],
    versionPattern: VERSION_WORD,
    lockFiles: [],
    timeoutMs: PROBE_TIMEOUT_MS,
  },
  stata: {
    kind: 'stata',
    label: 'Stata',
    interpreter: 'stata-mp',
    versionArgs: undefined,
    versionPattern: undefined,
    lockFiles: [],
    timeoutMs: PROBE_TIMEOUT_MS,
  },
};

/** The probe time limit of a toolchain command. */
export const TOOLCHAIN_TIMEOUT_MS = PROBE_TIMEOUT_MS;

export function languageSpec(kind: string): LanguageSpec | undefined {
  return Object.hasOwn(LANGUAGES, kind) ? LANGUAGES[kind as LanguageKind] : undefined;
}

const WHITESPACE = new RegExp(`[${WS}]+`, 'u');
const NOT_BLANK = new RegExp(`[^${WS}]`, 'u');
// `str.splitlines()` breaks at these, and at \r\n as one break.
// eslint-disable-next-line no-control-regex -- Python's `str.splitlines` breaks at these control characters
const LINE_BREAK = new RegExp('\\r\\n|[\\n\\r\\v\\f\\x1c\\x1d\\x1e\\x85\\u2028\\u2029]', 'u');

/** Python's `str.splitlines()`. */
export function pythonLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split(LINE_BREAK);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Python's `str.strip()`. */
export function pythonStrip(text: string): string {
  return text.replace(new RegExp(`^[${WS}]+|[${WS}]+$`, 'gu'), '');
}

/** True when the text has a character that is not whitespace in Python's sense. */
export function hasText(text: string): boolean {
  return NOT_BLANK.test(text);
}

/** A tool's output as the value of an identity pair: one line, runs of whitespace as one space, `;` replaced by `_`. */
export function identityValue(text: string): string {
  return text
    .split(WHITESPACE)
    .filter((part) => part.length > 0)
    .join(' ')
    .replaceAll(';', '_');
}

/** `key=value` pairs sorted by key (as text, so `tool10` precedes `tool2`) and joined by `;`. */
export function identityString(pairs: Readonly<Record<string, string>>): string {
  return Object.keys(pairs)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => `${key}=${pairs[key] ?? ''}`)
    .join(';');
}

/** The version in what a probe printed, or `undefined`. `text` is standard output, or output and error joined by a line break. */
export function parseLanguageVersion(language: LanguageSpec, text: string): string | undefined {
  if (language.versionPattern !== undefined) return language.versionPattern.exec(text)?.[1];
  const lines = pythonLines(text)
    .map(pythonStrip)
    .filter((line) => line.length > 0);
  return lines[lines.length - 1];
}

/** The first line of a toolchain command's output that has text: standard output's, else standard error's. */
export function toolchainLine(stdout: string, stderr: string): string | undefined {
  return pythonLines(stdout).find(hasText) ?? pythonLines(stderr).find(hasText);
}

function text(value: JsonValue | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** The `interpreter` of a run block when it names one, else the language's default executable. */
export function languageInterpreter(
  language: LanguageSpec,
  run: JsonObject | null | undefined,
): string {
  return text(run?.['interpreter']) ?? language.interpreter;
}

/** The `interpreter_version` a Stata run block declares. */
export function declaredVersion(run: JsonObject | null | undefined): string | undefined {
  return text(run?.['interpreter_version']);
}

/** The `toolchain` of a `command` run block (a list of non-empty argv lists), or `undefined` when it has none or is malformed. */
export function toolchainOf(run: JsonObject | null | undefined): string[][] | undefined {
  const raw = run?.['toolchain'];
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: string[][] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length === 0) return undefined;
    if (!entry.every((part): part is string => typeof part === 'string')) return undefined;
    out.push(entry);
  }
  return out;
}
