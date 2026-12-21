package io.acadus.engine

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * The environment identity of producers of the `r`, `julia`, `matlab`, `octave` and `stata` kinds and of
 * `command` producers with a `toolchain`, as acadus-exp records it for a bare environment
 * (`acadus_exp.languages` and `acadus_exp.runs.identity_record`). The text rules are Python's
 * (`str.split()`, `str.splitlines()`, `sorted`), so they are written out here; the shared cases in
 * `src/test/testData/identity/cases.json` hold this and the VS Code core to the same strings.
 * TypeScript: `runformat/LanguageIdentity.ts`.
 */
object LanguageIdentity {

    /** One language: the executable probed, what the probe prints, and the lock files hashed into `lock=`. */
    class Spec(
        val kind: String,
        /** What the note names when the version cannot be read. */
        val label: String,
        val interpreter: String,
        /** Appended to the interpreter; null when the language is not probed (Stata). */
        val versionArgs: List<String>?,
        /** Group 1 is the version. Null: the last non-empty line of standard output. */
        val versionPattern: Regex?,
        /** The first one that exists at the project root is hashed. */
        val lockFiles: List<String>,
        val timeoutMs: Long = PROBE_TIMEOUT_MS
    )

    const val PROBE_TIMEOUT_MS = 300_000L

    /** MATLAB starts its desktop runtime for every call. */
    const val SLOW_PROBE_TIMEOUT_MS = 900_000L

    /** Python's `str.isspace` set, which `\s` and `trim` only roughly match. */
    private const val WS = """\t\n\u000B\f\r\u001C-\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000"""

    /** `\bversion\s+(\d+(?:\.\d+)+\S*)` of Python's `re`, with its Unicode word boundary, digits and whitespace. */
    private val VERSION_WORD = Regex("""(?<![\p{L}\p{N}_])version[$WS]+(\p{Nd}+(?:\.\p{Nd}+)+[^$WS]*)""")

    private val SPECS: Map<String, Spec> = listOf(
        Spec("r", "R", "Rscript", listOf("--version"), VERSION_WORD, listOf("renv.lock")),
        Spec("julia", "Julia", "julia", listOf("--version"), VERSION_WORD, listOf("Manifest.toml", "JuliaManifest.toml")),
        Spec("matlab", "MATLAB", "matlab", listOf("-batch", "disp(version)"), null, emptyList(), SLOW_PROBE_TIMEOUT_MS),
        Spec("octave", "Octave", "octave", listOf("--version"), VERSION_WORD, emptyList()),
        Spec("stata", "Stata", "stata-mp", null, null, emptyList())
    ).associateBy { it.kind }

    fun languageFor(runKind: String): Spec? = SPECS[runKind]

    private val WHITESPACE = Regex("[$WS]+")
    private val LINE_BREAK = Regex("""\r\n|[\n\r\u000B\u000C\u001C\u001D\u001E\u0085\u2028\u2029]""")
    private val NOT_BLANK = Regex("[^$WS]")
    private val EDGES = Regex("^[$WS]+|[$WS]+\$")

    /** Python's `str.splitlines()`. */
    fun pythonLines(text: String): List<String> {
        if (text.isEmpty()) return emptyList()
        val lines = text.split(LINE_BREAK).toMutableList()
        if (lines.last().isEmpty()) lines.removeAt(lines.size - 1)
        return lines
    }

    /** Python's `str.strip()`. */
    fun pythonStrip(text: String): String = text.replace(EDGES, "")

    /** True when the text has a character that is not whitespace in Python's sense. */
    fun hasText(text: String): Boolean = NOT_BLANK.containsMatchIn(text)

    /** A tool's output as the value of an identity pair: runs of whitespace as one space, `;` replaced by `_`. */
    fun identityValue(text: String): String =
        text.split(WHITESPACE).filter { it.isNotEmpty() }.joinToString(" ").replace(';', '_')

    /** `key=value` pairs sorted by key (as text, so `tool10` precedes `tool2`) and joined by `;`. */
    fun identityString(pairs: Map<String, String>): String =
        pairs.keys.sorted().joinToString(";") { "$it=${pairs.getValue(it)}" }

    /** The version in what a probe printed, or null. [text] is standard output, or output and error joined by a line break. */
    fun parseVersion(language: Spec, text: String): String? {
        language.versionPattern?.let { return it.find(text)?.groupValues?.get(1) }
        return pythonLines(text).map(::pythonStrip).lastOrNull { it.isNotEmpty() }
    }

    /** The first line of a toolchain command's output that has text: standard output's, else standard error's. */
    fun toolchainLine(stdout: String, stderr: String): String? =
        pythonLines(stdout).firstOrNull(::hasText) ?: pythonLines(stderr).firstOrNull(::hasText)

    private fun text(value: kotlinx.serialization.json.JsonElement?): String? =
        (value as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull?.takeIf { it.isNotEmpty() }

    /** The `interpreter` of a run block when it names one, else the language's default executable. */
    fun interpreterOf(language: Spec, run: JsonObject?): String = text(run?.get("interpreter")) ?: language.interpreter

    /** The `interpreter_version` a Stata run block declares. */
    fun declaredVersion(run: JsonObject?): String? = text(run?.get("interpreter_version"))

    /** The `toolchain` of a `command` run block (a list of non-empty argv lists), or null when it has none or is malformed. */
    fun toolchainOf(run: JsonObject?): List<List<String>>? {
        val raw = run?.get("toolchain") as? JsonArray ?: return null
        if (raw.isEmpty()) return null
        return raw.map { entry ->
            val argv = entry as? JsonArray ?: return null
            if (argv.isEmpty()) return null
            argv.map { part -> (part as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null }
        }
    }

    // --- running the version commands ----------------------------------------------------------

    class Output(val stdout: String, val stderr: String)

    /** Runs a command and returns what it printed; null when it did not start, timed out or exited with a code other than 0. */
    fun interface Runner {
        fun run(argv: List<String>, cwd: File?, timeoutMs: Long): Output?
    }

    /** Starts the command as a process. The whole tree ends when the time limit passes. */
    object ProcessRunner : Runner {
        override fun run(argv: List<String>, cwd: File?, timeoutMs: Long): Output? {
            val process = try {
                ProcessBuilder(argv).directory(cwd).start()
            } catch (_: Exception) {
                return null
            }
            try {
                process.outputStream.close()
                val out = java.util.concurrent.CompletableFuture.supplyAsync { process.inputStream.readBytes() }
                val err = java.util.concurrent.CompletableFuture.supplyAsync { process.errorStream.readBytes() }
                if (!process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                    process.descendants().forEach { it.destroyForcibly() }
                    process.destroyForcibly()
                    return null
                }
                if (process.exitValue() != 0) return null
                return Output(String(out.get(5, TimeUnit.SECONDS), Charsets.UTF_8), String(err.get(5, TimeUnit.SECONDS), Charsets.UTF_8))
            } catch (_: Exception) {
                process.destroyForcibly()
                return null
            }
        }
    }

    /** What runs the version commands. Tests replace it. */
    @Volatile
    internal var runner: Runner = ProcessRunner

    private val outputs = ConcurrentHashMap<String, java.util.Optional<Output>>()

    /** Forgets what the commands printed, for tests. */
    internal fun clearProbes() = outputs.clear()

    /**
     * Runs a version command in [cwd], once per command line in a session (a relative executable path once per
     * directory), the way the Python probe runs once per interpreter.
     */
    fun probe(argv: List<String>, cwd: File?, timeoutMs: Long): Output? {
        val executable = argv.firstOrNull().orEmpty()
        val relative = ('/' in executable || '\\' in executable) && !File(executable).isAbsolute
        val key = (if (relative) cwd?.path.orEmpty() else "") + "\u0000" + argv.joinToString("\u0000")
        return outputs.getOrPut(key) { java.util.Optional.ofNullable(runner.run(argv, cwd, timeoutMs)) }.orElse(null)
    }

    // --- the identity ---------------------------------------------------------------------------

    /** The pairs and notes of an identity; see [FingerprintService.environmentIdentity]. */
    class Pairs(val pairs: MutableMap<String, String>, val notes: MutableList<String>)

    /** `<kind>=<version>` of a language producer. [lock] is the hash of the language's lock file, if any. */
    fun languagePairs(language: Spec, run: JsonObject?, cwd: File?, lock: String?): Pairs {
        val version: String? = if (language.versionArgs == null) {
            declaredVersion(run)?.let(::identityValue)
        } else {
            probe(listOf(interpreterOf(language, run)) + language.versionArgs, cwd, language.timeoutMs)?.let { out ->
                // R printed its version on standard error before 4.2; MATLAB's answer is standard output alone.
                val text = if (language.kind == "matlab") out.stdout else "${out.stdout}\n${out.stderr}"
                parseVersion(language, text)?.let(::identityValue)
            }
        }
        val pairs = mutableMapOf(language.kind to (version?.takeIf { it.isNotEmpty() } ?: "unknown"))
        if (lock != null) pairs["lock"] = lock
        val notes = mutableListOf<String>()
        if (version.isNullOrEmpty()) notes += "The ${language.label} version could not be determined."
        return Pairs(pairs, notes)
    }

    /** Adds `tool<N>` for each toolchain command to [target]. */
    fun addToolchain(target: Pairs, toolchain: List<List<String>>, cwd: File?) {
        var unknown = false
        toolchain.forEachIndexed { index, argv ->
            val out = probe(argv, cwd, PROBE_TIMEOUT_MS)
            val line = out?.let { toolchainLine(it.stdout, it.stderr) }
            target.pairs["tool${index + 1}"] = line?.let(::identityValue) ?: "unknown"
            if (line == null) unknown = true
        }
        if (unknown) target.notes += "A toolchain command gave no version line."
    }
}
