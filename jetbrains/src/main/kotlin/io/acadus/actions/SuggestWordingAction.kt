package io.acadus.actions

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import io.acadus.engine.AcadusProjectDetector
import io.acadus.ui.WordingFlow
import java.io.File

/** Suggest Wording for every sentence whose rule is broken. */
class SuggestWordingAction : AnAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath?.let { AcadusProjectDetector.isEnabled(File(it)) } == true
    }

    override fun actionPerformed(e: AnActionEvent) {
        WordingFlow.suggest(e.project ?: return)
    }
}
