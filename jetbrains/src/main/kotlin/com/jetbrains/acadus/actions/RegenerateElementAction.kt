package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.jetbrains.acadus.AcadusBundle

class RegenerateElementAction : AnAction(AcadusBundle.message("action.regenerateElement")) {
    override fun actionPerformed(e: AnActionEvent) {
        // Will be wired to PropagationService in M5
    }
}
