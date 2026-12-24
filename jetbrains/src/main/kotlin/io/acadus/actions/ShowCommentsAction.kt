package io.acadus.actions

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.wm.ToolWindowManager
import io.acadus.engine.AcadusProjectDetector
import java.io.File

/** Open the Comments tab of the Acadus tool window. */
class ShowCommentsAction : AnAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath?.let { AcadusProjectDetector.isEnabled(File(it)) } == true
    }

    override fun actionPerformed(e: AnActionEvent) {
        val window = e.project?.let { ToolWindowManager.getInstance(it).getToolWindow("Acadus") } ?: return
        window.activate {
            val contents = window.contentManager
            contents.contents.firstOrNull { it.displayName == "Comments" }?.let(contents::setSelectedContent)
        }
    }
}
