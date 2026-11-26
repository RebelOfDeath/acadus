/**
 * Pure check for whether a `.bib` file is wired into a LaTeX document through BibTeX or biblatex.
 * Kotlin: `LaTeXBibliographyCheck`. Commented-out declarations are not special-cased, as in Kotlin.
 */

const BIBLIOGRAPHY = /\\bibliography\{([^}]*)\}/g;
const ADD_BIB_RESOURCE = /\\addbibresource(?:\[[^\]]*\])?\{([^}]*)\}/g;

function removeBibSuffix(name: string): string {
  return name.endsWith('.bib') ? name.slice(0, -4) : name;
}

function declaredNames(sources: readonly string[]): string[] {
  return sources.flatMap((source) => {
    const bibliography = [...source.matchAll(BIBLIOGRAPHY)].flatMap((m) => (m[1] ?? '').split(','));
    const addBibResource = [...source.matchAll(ADD_BIB_RESOURCE)].map((m) => m[1] ?? '');
    return [...bibliography, ...addBibResource].map((n) => n.trim()).filter((n) => n !== '');
  });
}

/** Whether any of `sources` declares `bibFileName` (for example `references.bib`) through `\bibliography{}` or `\addbibresource{}`. */
export function isBibFileDeclared(sources: readonly string[], bibFileName: string): boolean {
  const wanted = removeBibSuffix(bibFileName);
  return declaredNames(sources).some((n) => removeBibSuffix(n) === wanted);
}

/** Every `.bib` path `sources` declare, in order, as written, with `.bib` added where omitted, without repeats. */
export function declaredBibFiles(sources: readonly string[]): string[] {
  return [...new Set(declaredNames(sources).map((n) => (n.endsWith('.bib') ? n : `${n}.bib`)))];
}
