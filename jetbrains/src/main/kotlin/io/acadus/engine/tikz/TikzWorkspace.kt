package io.acadus.engine.tikz

import java.io.IOException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.util.UUID

/**
 * What the host logic of the diagram editor takes from the project. The IDE implementation is
 * [IdeTikzWorkspace]; tests give one over a folder on disk. Every call may block, so none is made on the EDT.
 */
interface TikzWorkspace {
    /** The project folder. Images are read and written only inside it. */
    val root: Path

    /** The text of a file, with unsaved changes of an open document. Line endings are `\n`. */
    fun readText(file: Path): String?

    fun texFiles(): List<Path>

    /** The root document that [file] belongs to, as the LaTeX services resolve it. */
    fun rootFor(file: Path): Path?

    fun rootDocument(): Path?

    fun includedFiles(rootFile: Path): List<Path>

    /** The generated values of `\acadusvalue` for a picture compiled in [rootDir]: id to value, and the file's text. */
    fun values(rootDir: Path): Pair<Map<String, String>, String>

    /** Where the generated values may be read from in a compile that runs in [rootDir]. */
    fun valuesFiles(rootDir: Path): List<Path> =
        listOf(rootDir.resolve("acadus-values.tex"), rootDir.resolve("../acadus-values.tex").normalize())

    /** `lualatex` or `xelatex` when the LaTeX settings ask for it. */
    fun unicodeEngine(): String?

    /** A folder of the IDE for rendered images and dumped TeX formats. */
    val cacheDir: Path

    val processes: TikzProcessRunner

    /** Whether [file] is inside the project once every symbolic link on the way is followed. */
    fun inProject(file: Path): Boolean {
        val normalized = file.toAbsolutePath().normalize()
        val base = root.toAbsolutePath().normalize()
        if (!normalized.startsWith(base)) return false
        // The nearest ancestor that exists decides: a new file cannot be a link yet.
        var existing: Path = normalized
        while (!Files.exists(existing, LinkOption.NOFOLLOW_LINKS)) existing = existing.parent ?: return false
        return try {
            existing.toRealPath().startsWith(base.toRealPath())
        } catch (_: IOException) {
            false
        }
    }
}

internal object TikzIo {
    fun readBytes(file: Path): ByteArray? = try {
        if (Files.isRegularFile(file)) Files.readAllBytes(file) else null
    } catch (_: IOException) {
        null
    }

    fun writeAtomic(file: Path, data: ByteArray) {
        Files.createDirectories(file.parent)
        // Not `createTempFile`, whose files only their owner can read: an export is there to be shared.
        val partial = file.resolveSibling("${file.fileName}.${UUID.randomUUID()}.tmp")
        try {
            Files.write(partial, data, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)
            Files.move(partial, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            Files.deleteIfExists(partial)
        }
    }

    /** Creates a file that does not exist yet. False when something has the name already. */
    fun createExclusive(file: Path, data: ByteArray): Boolean = try {
        Files.write(file, data, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)
        true
    } catch (_: FileAlreadyExistsException) {
        false
    }

    fun deleteRecursively(dir: Path) {
        dir.toFile().deleteRecursively()
    }
}
