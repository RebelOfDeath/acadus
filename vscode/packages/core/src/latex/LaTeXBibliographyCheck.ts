const BIBLIOGRAPHY_PATTERN = /\\bibliography\{([^}]*)}/g;
const ADD_BIB_RESOURCE_PATTERN = /\\addbibresource(?:\[[^\]]*])?\{([^}]*)}/g;

function declaredNames(sources: readonly string[]): string[] {
  return sources.flatMap((source) => {
    const bibliography = [...source.matchAll(BIBLIOGRAPHY_PATTERN)].flatMap((m) =>
      (m[1] as string).split(','),
    );
    const addBibResource = [...source.matchAll(ADD_BIB_RESOURCE_PATTERN)].map(
      (m) => m[1] as string,
    );
    return [...bibliography, ...addBibResource]
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
  });
}

function withoutBibSuffix(name: string): string {
  return name.endsWith('.bib') ? name.slice(0, -4) : name;
}

/** Whether a `.bib` file is wired into a LaTeX document through BibTeX or biblatex. Kotlin: `LaTeXBibliographyCheck`. */
export const LaTeXBibliographyCheck = {
  /** True when any of `sources` declares `bibFileName` (for example `references.bib`) with `\bibliography{}` or `\addbibresource{}`. */
  isDeclared(sources: readonly string[], bibFileName: string): boolean {
    const wanted = withoutBibSuffix(bibFileName);
    return declaredNames(sources).some((name) => withoutBibSuffix(name) === wanted);
  },

  /** Every `.bib` path `sources` declare, in order, as written (relative to the root document) with `.bib` added where omitted. */
  declaredBibFiles(sources: readonly string[]): string[] {
    const files = declaredNames(sources).map((name) =>
      name.endsWith('.bib') ? name : `${name}.bib`,
    );
    return [...new Set(files)];
  },
};
