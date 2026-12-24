package io.acadus.engine

import com.intellij.openapi.vfs.LocalFileSystem
import java.io.File

/**
 * Adds [entry] to the `.gitignore` of the project at [baseDir] unless the text already contains it anywhere (so a
 * commented-out line counts as present). A missing or blank file gets only the entry; otherwise the entry follows
 * the existing text after a newline. TypeScript: `scaffold/gitignore.ts`.
 */
fun ensureGitignoreEntry(baseDir: File, entry: String) {
    val gitignore = File(baseDir, ".gitignore")
    val existing = if (gitignore.exists()) gitignore.readText() else ""
    if (existing.contains(entry)) return
    gitignore.writeText(if (existing.isBlank()) "$entry\n" else "$existing\n$entry\n")
    LocalFileSystem.getInstance().refreshIoFiles(listOf(gitignore), true, false, null)
}
