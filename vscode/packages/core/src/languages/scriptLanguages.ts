import type { JsonObject } from '../model/json';

/**
 * The languages besides Python that a producer script can be written in. `matlab` stands for both MATLAB and
 * GNU Octave, which share the `.m` extension; the run kind that Register Producer writes for it follows the
 * setting `acadus.languages.mPreference`. The contract is `notes/oss/LANGUAGES.md`.
 */
export type ScriptLanguage = 'r' | 'julia' | 'matlab' | 'stata';

/** The run kinds of the interpreted languages, as the manifest's `run:` block names them. */
export type InterpretedRunKind = 'r' | 'julia' | 'matlab' | 'octave' | 'stata';

/** What `acadus.languages.mPreference` can be. */
export type MPreference = 'matlab' | 'octave';

/** The language of a script by its extension (`.R` and `.r`, `.jl`, `.m`, `.do`), or `null` (Python included). */
export function scriptLanguageOf(file: string): ScriptLanguage | null {
  const name = file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  switch (name.slice(dot + 1)) {
    case 'R':
    case 'r':
      return 'r';
    case 'jl':
      return 'julia';
    case 'm':
      return 'matlab';
    case 'do':
      return 'stata';
    default:
      return null;
  }
}

/** The run kind for a script of `language`; `.m` follows `mPreference`. */
export function runKindOf(language: ScriptLanguage, mPreference: MPreference): InterpretedRunKind {
  return language === 'matlab' ? mPreference : language;
}

/** The `run:` block Register Producer writes for a script, or `null` for a Python script or an unknown extension. */
export function runBlockForScript(script: string, mPreference: MPreference): JsonObject | null {
  const language = scriptLanguageOf(script);
  if (language === null) return null;
  return { kind: runKindOf(language, mPreference), script };
}

/** The file name of `script` without the extension of a language this module knows (`.py` included). */
export function producerIdOfScript(script: string): string {
  const name = script.slice(script.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot < 0) return name;
  const ext = name.slice(dot + 1);
  return ext === 'py' || scriptLanguageOf(name) !== null ? name.slice(0, dot) : name;
}
