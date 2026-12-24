package io.acadus.ui.comments

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.ide.BrowserUtil
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileTypes.FileTypeManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.testFramework.LightVirtualFile
import io.acadus.AcadusBundle
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.comments.CommentFormat
import io.acadus.engine.comments.CommentLink
import io.acadus.mcp.KnowledgeBaseOps
import io.acadus.ui.navigateToArtifact
import io.acadus.ui.openRunLogs
import java.io.File

/** Opens what a link of a comment points to. Called on the UI thread. */
internal object CommentLinkOpener {

    /** [file] of the project, or null when the path is missing or leads out of it, also through a symbolic link. */
    fun projectFile(project: Project, file: String): File? {
        val root = project.basePath?.let { File(it) } ?: return null
        if (!CommentFormat.isSafeRelativePath(file)) return null
        val target = File(root, file)
        return target.takeIf { it.isFile && it.canonicalFile.startsWith(root.canonicalFile) }
    }

    fun open(project: Project, link: CommentLink) {
        when (link.kind) {
            "web" -> BrowserUtil.browse(link.target)
            "file" -> if (!openFile(project, link.target, link.line)) missing(project, link)
            "run" -> if (!openRunLogs(project, link.target)) missing(project, link)
            "value", "figure" ->
                if (project.service<ProvenanceGraphService>().artifactDecl(link.target) == null) missing(project, link)
                else navigateToArtifact(project, link.target)
            "paper" -> openPaper(project, link)
            "commit" -> openCommit(project, link)
        }
    }

    /** [line] is 1-based. */
    fun openFile(project: Project, file: String, line: Int?): Boolean {
        val target = projectFile(project, file) ?: return false
        val virtual = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(target) ?: return false
        val descriptor = if (line != null && line >= 1) OpenFileDescriptor(project, virtual, line - 1, 0)
        else OpenFileDescriptor(project, virtual)
        FileEditorManager.getInstance(project).openTextEditor(descriptor, true)
        return true
    }

    private fun openPaper(project: Project, link: CommentLink) {
        ApplicationManager.getApplication().executeOnPooledThread {
            val failure = runCatching { KnowledgeBaseOps(project).open("paper", link.target) }.exceptionOrNull()
            if (failure != null) onUi(project) { info(project, failure.message.orEmpty()) }
        }
    }

    private fun openCommit(project: Project, link: CommentLink) {
        val root = project.basePath ?: return
        ApplicationManager.getApplication().executeOnPooledThread {
            val shown = runCatching {
                // The hash is checked to be hexadecimal when the link is read, so it cannot pass as an option.
                val command = GeneralCommandLine("git", "--no-optional-locks", "show", "--stat", "--patch", "--no-color", link.target, "--")
                    .withWorkDirectory(root).withCharset(Charsets.UTF_8)
                CapturingProcessHandler(command).runProcess(20_000).takeIf { it.exitCode == 0 }?.stdout
            }.getOrNull()
            onUi(project) {
                if (shown == null) return@onUi missing(project, link)
                val file = LightVirtualFile(
                    "${link.target.take(12)}.diff",
                    FileTypeManager.getInstance().getFileTypeByExtension("diff"),
                    shown.take(1024 * 1024).replace("\r\n", "\n")
                ).apply { isWritable = false }
                FileEditorManager.getInstance(project).openFile(file, true)
            }
        }
    }

    private fun onUi(project: Project, action: () -> Unit) {
        ApplicationManager.getApplication().invokeLater(action, project.disposed)
    }

    private fun missing(project: Project, link: CommentLink) =
        info(project, AcadusBundle.message("comments.link.missing", link.kind, link.target))

    private fun info(project: Project, message: String) =
        Messages.showInfoMessage(project, message, AcadusBundle.message("comments.title"))
}
