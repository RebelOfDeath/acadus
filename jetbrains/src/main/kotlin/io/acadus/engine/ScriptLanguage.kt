package io.acadus.engine

/**
 * The languages a producer's script can be written in. [runKind] is the `kind` of the manifest's
 * `run:` block. Python is the only one the built-in runner runs; the others run through acadus-exp.
 * The contract is `spec/` and the language spec shared with acadus-exp and the VS Code core.
 */
enum class ScriptLanguage(val runKind: String, val displayName: String, val extensions: Set<String>) {
    PYTHON("python", "Python", setOf("py")),
    R("r", "R", setOf("r")),
    JULIA("julia", "Julia", setOf("jl")),
    MATLAB("matlab", "MATLAB", setOf("m")),
    OCTAVE("octave", "Octave", setOf("m")),
    STATA("stata", "Stata", setOf("do"));

    /** Whether the manifest needs a `run:` block for it. A Python script is the plain `script:` form. */
    val needsRunBlock: Boolean get() = this != PYTHON

    companion object {
        /** The run kinds, other than `python`, that name a script to run with an interpreter. */
        val INTERPRETED_KINDS: Set<String> = entries.filter { it != PYTHON }.map { it.runKind }.toSet()

        /** Values of `acadus.languages.mPreference`. */
        const val M_MATLAB = "matlab"
        const val M_OCTAVE = "octave"

        /** The language of a script by file extension (`.R` and `.r` alike), or null. [mPreference] picks MATLAB or Octave for `.m`. */
        fun forExtension(extension: String?, mPreference: String = M_MATLAB): ScriptLanguage? {
            val ext = extension?.lowercase()?.removePrefix(".") ?: return null
            if (ext == "m") return if (mPreference.trim().equals(M_OCTAVE, ignoreCase = true)) OCTAVE else MATLAB
            return entries.firstOrNull { ext in it.extensions }
        }

        fun forPath(path: String, mPreference: String = M_MATLAB): ScriptLanguage? =
            forExtension(path.substringAfterLast('/').substringAfterLast('\\').substringAfterLast('.', ""), mPreference)

        fun forRunKind(kind: String): ScriptLanguage? = entries.firstOrNull { it.runKind == kind }

        /** The producer id Register Producer suggests for [script]: its file name without the extension. */
        fun producerIdFor(script: String): String =
            script.substringAfterLast('/').substringAfterLast('\\').let { name ->
                if ('.' in name.removePrefix(".")) name.substringBeforeLast('.') else name
            }
    }
}
