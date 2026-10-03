package com.jetbrains.acadus.mcp

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.AcadusProjectDetector
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.StaleReason
import java.io.File

/**
 * A failure the calling agent should see verbatim (unknown id, project not initialized, bad
 * argument). The MCP bridge turns it into an MCP tool error; anything else is a real bug.
 */
class AcadusToolException(message: String) : Exception(message)

internal fun toolError(message: String): Nothing = throw AcadusToolException(message)

internal fun Project.baseDirFile(): File =
    File(basePath ?: toolError("This project has no base directory on disk."))

internal fun Project.requireAcadusProject() {
    if (!AcadusProjectDetector.isEnabled(baseDirFile())) {
        toolError("This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.")
    }
}

/** Resolves a project-relative path, refusing anything that escapes the project directory. */
internal fun Project.resolveInProject(relativePath: String): File {
    val base = baseDirFile().canonicalFile
    val target = File(base, relativePath.removePrefix("/")).canonicalFile
    if (!target.toPath().startsWith(base.toPath())) toolError("Path '$relativePath' is outside the project directory.")
    return target
}

internal fun Project.relativize(file: File): String {
    val base = baseDirFile().canonicalFile.toPath()
    val path = file.canonicalFile.toPath()
    return if (path.startsWith(base)) base.relativize(path).toString() else path.toString()
}

/** 1-based line of [offset] in a project-relative file, from the in-memory document when one is open. */
internal fun Project.lineOf(relativePath: String, offset: Int): Int? {
    val vf = LocalFileSystem.getInstance().findFileByIoFile(File(baseDirFile(), relativePath)) ?: return null
    return ReadAction.compute<Int?, Exception> {
        val document = FileDocumentManager.getInstance().getDocument(vf) ?: return@compute null
        if (offset < 0 || offset > document.textLength) null else document.getLineNumber(offset) + 1
    }
}

/**
 * Rebuilds the provenance graph synchronously and tells the rest of the plugin, the way
 * Reindex does; manifest writes only schedule an asynchronous rebuild of their own.
 */
internal fun Project.rebuildGraph() {
    service<ProvenanceGraphService>().rebuild()
    service<StalenessDetector>().recomputeAll()
    ApplicationManager.getApplication().invokeLater {
        if (!isDisposed) messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
    }
}

internal fun StaleReason.wireName(): String = if (this == StaleReason.NONE) "fresh" else name.lowercase()

internal fun ArtifactKind.wireName(): String = name.lowercase()

internal fun parseArtifactKind(kind: String): ArtifactKind =
    ArtifactKind.entries.firstOrNull { it.name.equals(kind.trim(), ignoreCase = true) }
        ?: toolError("Unknown artifact kind '$kind'. Use 'figure' or 'value'.")

/** The manuscript snippet that binds [artifact], as DeclareArtifactDialog copies it to the clipboard. */
internal fun bindingSnippet(artifact: ArtifactDecl): String = when (artifact.kind) {
    ArtifactKind.FIGURE -> "% acadus:figure id=${artifact.id}\n\\includegraphics{${artifact.path}}"
    ArtifactKind.VALUE -> "\\acadusvalue{${artifact.id}}"
}

internal fun String.tail(maxChars: Int): String =
    if (length <= maxChars) this else "…" + takeLast(maxChars)

/** Runs [block] on the EDT and returns its result; inline when already there (tests, actions). */
internal fun <T> onEdt(block: () -> T): T {
    val app = ApplicationManager.getApplication()
    if (app.isDispatchThread) return block()
    var result: Result<T>? = null
    app.invokeAndWait { result = runCatching(block) }
    return result!!.getOrThrow()
}
