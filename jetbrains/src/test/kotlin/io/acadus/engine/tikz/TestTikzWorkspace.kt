package io.acadus.engine.tikz

import java.nio.file.Files
import java.nio.file.Path
import kotlin.io.path.extension

/** A [TikzWorkspace] over a temporary folder, with a fake in place of TeX and the image converters. */
class TestTikzWorkspace(override val root: Path = Files.createTempDirectory("tikz-test-").toRealPath()) : TikzWorkspace {

    val commands = mutableListOf<List<String>>()

    /** What a program does: by default nothing is installed. */
    var program: (argv: List<String>, cwd: Path, cancel: TikzCancel) -> TikzProcessResult = { _, _, _ -> TikzProcessResult(-1, startError = true) }

    /** The same with the environment, for a test that runs real programs. Stands in for [program] when set. */
    var run: ((argv: List<String>, cwd: Path, env: Map<String, String>, cancel: TikzCancel) -> TikzProcessResult)? = null

    var values: Map<String, String> = emptyMap()

    /** The text of the values file, when it is not [values] as they print. */
    var valuesText: String? = null

    override val cacheDir: Path = Files.createTempDirectory("tikz-cache-")

    override val processes = TikzProcessRunner { argv, cwd, env, _, cancel ->
        synchronized(commands) { commands.add(argv) }
        run?.invoke(argv, cwd, env, cancel) ?: program(argv, cwd, cancel)
    }

    fun write(name: String, text: String): Path = write(name, text.toByteArray())

    fun write(name: String, data: ByteArray): Path {
        val file = root.resolve(name)
        Files.createDirectories(file.parent)
        Files.write(file, data)
        return file
    }

    override fun readText(file: Path): String? = TikzIo.readBytes(file)?.toString(Charsets.UTF_8)

    override fun texFiles(): List<Path> =
        Files.walk(root).use { paths -> paths.filter { it.extension == "tex" }.sorted().toList() }

    override fun rootFor(file: Path): Path? = null

    override fun rootDocument(): Path? = texFiles().firstOrNull { readText(it)?.contains("\\documentclass") == true }

    override fun includedFiles(rootFile: Path): List<Path> = listOf(rootFile) +
        Regex("""\\input\{([^}]+)\}""").findAll(readText(rootFile).orEmpty())
            .map { rootFile.resolveSibling(it.groupValues[1]) }.filter { Files.isRegularFile(it) }

    override fun values(rootDir: Path): Pair<Map<String, String>, String> = values to (valuesText ?: values.toString())

    override fun unicodeEngine(): String? = null

    fun delete() {
        TikzIo.deleteRecursively(root)
        TikzIo.deleteRecursively(cacheDir)
    }
}
