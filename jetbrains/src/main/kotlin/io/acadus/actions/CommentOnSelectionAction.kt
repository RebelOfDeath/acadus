package io.acadus.actions

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.vfs.VfsUtilCore
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.comments.CommentService
import io.acadus.ui.comments.CommentMarkers
import io.acadus.ui.comments.commentTask
import java.io.File

/** Comment on Selection: start a thread on the text selected in a `.tex` file. */
class CommentOnSelectionAction : AnAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.EDT

    override fun update(e: AnActionEvent) {
        val editor = e.getData(CommonDataKeys.EDITOR)
        val visible = target(e.project, e) != null
        e.presentation.isVisible = visible
        e.presentation.isEnabled = visible && editor?.selectionModel?.hasSelection() == true
    }

    /** The path of the manuscript file under the caret, relative to an Acadus project. */
    private fun target(project: Project?, e: AnActionEvent): String? {
        val base = project?.basePath ?: return null
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE) ?: return null
        if (!CommentService.COMMENTABLE.containsMatchIn(file.name) || !AcadusProjectDetector.isEnabled(File(base))) return null
        return project.guessProjectDir()?.let { VfsUtilCore.getRelativePath(file, it) }
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return
        val file = target(project, e) ?: return
        comment(project, editor, file) {
            Messages.showMultilineInputDialog(
                project, AcadusBundle.message("comments.new.message"), AcadusBundle.message("comments.new.title"),
                null, null, null
            )
        }
    }

    internal fun comment(project: Project, editor: Editor, file: String, ask: () -> String?) {
        // Taken before the question, so the place is the one the person selected.
        val start = editor.selectionModel.selectionStart
        val end = editor.selectionModel.selectionEnd
        val text = ask()?.trim()?.takeIf { it.isNotEmpty() } ?: return
        val service = project.service<CommentService>()
        commentTask(project, { service.start(file, start, end, text) }) {
            project.service<CommentMarkers>().start()
        }
    }
}
