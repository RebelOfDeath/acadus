package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.jetbrains.acadus.AcadusBundle

class CheckCitationsAction : AnAction(AcadusBundle.message("action.checkCitations")) {
    override fun actionPerformed(e: AnActionEvent) {
        // Will be wired to ArsAdapter in M8
    }
}
