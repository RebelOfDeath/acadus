package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.ProvenanceGraphService

class ReindexAction : AnAction(AcadusBundle.message("action.reindex"), "", AllIcons.Actions.Refresh) {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()
        project.messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
    }
}
