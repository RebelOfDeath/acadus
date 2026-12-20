package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusEvents
import io.acadus.engine.ProvenanceGraphService

class ReindexAction : AnAction(AcadusBundle.message("action.reindex"), "", AllIcons.Actions.Refresh) {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()
        project.messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
    }
}
