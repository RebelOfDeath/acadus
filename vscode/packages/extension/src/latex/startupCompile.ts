/**
 * Whether the project is compiled when it opens (parity item XC-51): the root document has no PDF next to
 * it, a LaTeX engine is installed, and the PDF sync mode is not `off`. A project without a LaTeX manuscript
 * counts as having its PDF (`hasCompiledPdf`), so nothing compiles there.
 *
 * Two guards go beyond the Kotlin plugin: a missing engine skips the compile instead of showing a failure on
 * every open, and mode `off` ("Acadus never compiles by itself") is honoured.
 */
export function shouldCompileAtStartup(state: {
  mode: 'off' | 'notify' | 'auto';
  hasCompiledPdf: boolean;
  engineAvailable: boolean;
}): { compile: boolean; reason: string } {
  if (state.mode === 'off') return { compile: false, reason: 'the PDF sync mode is off' };
  if (state.hasCompiledPdf)
    return { compile: false, reason: 'the PDF exists or there is no LaTeX manuscript' };
  if (!state.engineAvailable) return { compile: false, reason: 'no LaTeX engine was found' };
  return { compile: true, reason: 'the root document has no PDF' };
}
