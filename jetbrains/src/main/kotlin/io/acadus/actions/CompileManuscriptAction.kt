package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import io.acadus.AcadusBundle
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.engine.latex.TexFiles

/** Opens the root document next to its PDF and compiles it. Works in any project with a `.tex` file. */
class CompileManuscriptAction : AnAction(AcadusBundle.message("action.compileManuscript"), "", AllIcons.Actions.Compile) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        e.presentation.isEnabled = project != null && TexFiles.getInstance(project).all().isNotEmpty()
    }

    override fun actionPerformed(e: AnActionEvent) {
        e.project?.service<LaTeXPdfSyncService>()?.openManuscriptAndCompile()
    }
}
