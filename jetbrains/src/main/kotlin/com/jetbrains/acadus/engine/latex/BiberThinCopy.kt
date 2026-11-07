package com.jetbrains.acadus.engine.latex

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

/**
 * Works around TeX Live's universal (x86_64 + arm64) macOS biber failing to start.
 *
 * That biber unpacks its native slice on every run with `/usr/bin/lipo -extract_family`, which the
 * lipo in Xcode 27 rejects, so biber dies before reading any input (see
 * [BibliographyBackendFailure.LIPO_EXPLANATION]). A thin copy made once with `lipo -thin` runs
 * normally. This class makes that copy, checks that it runs, and caches it under
 * `~/Library/Caches/Acadus/biber/<key>/biber`; the compile then puts that directory first on
 * latexmk's PATH. latexmk's default `$biber` is the bare command `biber %O %S`, so a project's own
 * `.latexmkrc` that points `$biber` somewhere else still wins.
 *
 * The cache key is biber's resolved path, size and modification time, so a TeX Live update makes
 * a fresh copy. Nothing here runs anywhere but macOS, and nothing runs at all until a compile has
 * actually failed with the lipo error (or a copy for the current biber already exists).
 */
class BiberThinCopy(
    private val osName: String = System.getProperty("os.name") ?: "",
    private val osArch: String = System.getProperty("os.arch") ?: "",
    private val cacheRoot: File = File(System.getProperty("user.home"), "Library/Caches/Acadus/biber"),
    private val locateBiber: (path: String?) -> File? = ::findOnPath,
    private val run: (command: List<String>) -> ProcessOutput = ::runProcess
) {
    data class ProcessOutput(val exitCode: Int, val output: String)

    sealed interface Outcome {
        /** [dir] holds a working thin `biber`; put it first on PATH. */
        data class Ready(val dir: File) : Outcome
        data class Unavailable(val reason: String) : Outcome
    }

    val appliesToPlatform: Boolean get() = osName.lowercase().startsWith("mac")

    /** The directory of an already verified thin copy of the biber on [path], or null. Cheap: no process is started. */
    fun existingCopy(path: String?): File? {
        if (!appliesToPlatform) return null
        val biber = locateBiber(path) ?: return null
        if (!isUniversal(biber)) return null
        val dir = copyDir(biber, nativeArch() ?: return null)
        return dir.takeIf { File(it, "biber").canExecute() }
    }

    /** Makes (or reuses) a thin copy of the biber on [path] and checks that it runs. */
    fun prepare(path: String?): Outcome = synchronized(lock) {
        if (!appliesToPlatform) return Outcome.Unavailable("the thin-copy workaround only applies on macOS")
        val biber = locateBiber(path) ?: return Outcome.Unavailable("biber is not on PATH")
        if (!isUniversal(biber)) return Outcome.Unavailable("${biber.path} is not a universal binary")
        val arch = nativeArch() ?: return Outcome.Unavailable("unknown CPU architecture '$osArch'")
        val dir = copyDir(biber, arch)
        val target = File(dir, "biber")
        if (target.canExecute()) return Outcome.Ready(dir)

        if (!dir.isDirectory && !dir.mkdirs()) return Outcome.Unavailable("could not create ${dir.path}")
        val tmp = File(dir, "biber.tmp-${System.nanoTime()}")
        try {
            val lipo = run(listOf(LIPO, biber.path, "-thin", arch, "-output", tmp.path))
            if (lipo.exitCode != 0 || !tmp.isFile) {
                return Outcome.Unavailable("`lipo -thin $arch` failed: ${firstLine(lipo.output)}")
            }
            tmp.setExecutable(true, false)
            val version = run(listOf(tmp.path, "--version"))
            if (version.exitCode != 0 || !version.output.contains("biber version")) {
                return Outcome.Unavailable("the thin copy of biber did not run: ${firstLine(version.output)}")
            }
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            return Outcome.Ready(dir)
        } catch (e: Exception) {
            return Outcome.Unavailable("could not make a thin copy of biber: ${e.message}")
        } finally {
            tmp.delete()
        }
    }

    private fun nativeArch(): String? = when (osArch.lowercase()) {
        "aarch64", "arm64" -> "arm64"
        "x86_64", "amd64" -> "x86_64"
        else -> null
    }

    private fun copyDir(biber: File, arch: String): File {
        val key = "${biber.path}|${biber.length()}|${biber.lastModified()}|$arch"
        val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())
            .joinToString("") { "%02x".format(it) }.take(16)
        return File(cacheRoot, hash)
    }

    private fun firstLine(text: String) = text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: "no output"

    companion object {
        private const val LIPO = "/usr/bin/lipo"
        private val lock = Any()

        /** Mach-O fat header magics (32- and 64-bit, either byte order). */
        private val fatMagics = setOf(0xCAFEBABE.toInt(), 0xBEBAFECA.toInt(), 0xCAFEBABF.toInt(), 0xBFBAFECA.toInt())

        internal fun isUniversal(file: File): Boolean = try {
            file.inputStream().use { input ->
                val b = ByteArray(4)
                input.read(b) == 4 && ((b[0].toInt() and 0xFF shl 24) or (b[1].toInt() and 0xFF shl 16) or
                    (b[2].toInt() and 0xFF shl 8) or (b[3].toInt() and 0xFF)) in fatMagics
            }
        } catch (_: Exception) {
            false
        }

        /** The first executable `biber` on [path], with symlinks resolved (TeX Live links it from `/Library/TeX/texbin`). */
        internal fun findOnPath(path: String?): File? = path.orEmpty().split(File.pathSeparator)
            .asSequence().filter { it.isNotBlank() }
            .map { File(it, "biber") }
            .firstOrNull { it.isFile && it.canExecute() }
            ?.let { runCatching { it.canonicalFile }.getOrDefault(it) }

        private fun runProcess(command: List<String>): ProcessOutput {
            val output = CapturingProcessHandler(GeneralCommandLine(command)).runProcess(120_000)
            return ProcessOutput(if (output.isTimeout) -1 else output.exitCode, output.stdout + "\n" + output.stderr)
        }

        /** Puts [dir] first on [commandLine]'s PATH, keeping the rest of the PATH the command would have had. */
        internal fun routeThrough(commandLine: GeneralCommandLine, dir: File) {
            val current = pathOf(commandLine)
            commandLine.withEnvironment("PATH", if (current.isNullOrEmpty()) dir.path else dir.path + File.pathSeparator + current)
        }

        internal fun pathOf(commandLine: GeneralCommandLine): String? = commandLine.effectiveEnvironment["PATH"]
    }
}
