package com.jetbrains.acadus.ui

import com.intellij.codeInsight.daemon.LineMarkerInfo
import com.intellij.codeInsight.daemon.LineMarkerProvider
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.psi.PsiElement
import com.jetbrains.acadus.AcadusIcons
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason
import java.awt.event.MouseEvent

/**
 * U5: Gutter icon on the first line of Python scripts that are registered producers.
 *
 * Shows a fresh/stale icon (at least one artifact stale → stale icon), a tooltip
 * listing all artifacts with their current staleness, and a click menu with
 * Regenerate and Explain Freshness.
 */
class ProducerLineMarkerProvider : LineMarkerProvider {

    override fun getLineMarkerInfo(element: PsiElement): LineMarkerInfo<*>? {
        // Only match the very first leaf element in the file.
        if (element.firstChild != null) return null
        if (element.prevSibling != null) return null

        val vf = element.containingFile?.virtualFile ?: return null
        if (vf.extension != "py") return null

        val project = element.project
        val graphService = project.service<ProvenanceGraphService>()

        val basePath = project.basePath ?: return null
        val scriptRelPath = if (vf.path.startsWith(basePath))
            vf.path.removePrefix(basePath).removePrefix("/")
        else return null

        val producer = graphService.graph().producers.firstOrNull { it.script == scriptRelPath }
            ?: return null

        val detector = project.service<StalenessDetector>()
        val statuses = producer.artifacts.map { detector.statusFor(it.id) }
        val anyStale = statuses.any { it.reason != StaleReason.NONE }
        val icon = if (anyStale) AcadusIcons.GutterStale else AcadusIcons.GutterFresh

        val tooltip = buildString {
            append("Producer: ${producer.id} (${producer.script})\n")
            append("Artifacts:\n")
            for (artifact in producer.artifacts) {
                val status = statuses.firstOrNull { it.artifactId == artifact.id }
                val stateLabel = if (status?.reason == StaleReason.NONE) "fresh" else status?.reason?.name?.lowercase() ?: "?"
                append("  ${artifact.id} (${artifact.kind.name.lowercase()}) → ${artifact.path} [$stateLabel]\n")
            }
        }.trim()

        val navHandler = com.intellij.codeInsight.daemon.GutterIconNavigationHandler<PsiElement> { mouseEvent, _ ->
            showProducerMenu(mouseEvent, producer.id, project)
        }

        return LineMarkerInfo(
            element,
            element.textRange,
            icon,
            { tooltip },
            navHandler,
            GutterIconRenderer.Alignment.LEFT,
            { tooltip }
        )
    }

    private fun showProducerMenu(
        mouseEvent: MouseEvent,
        producerId: String,
        project: com.intellij.openapi.project.Project
    ) {
        val group = DefaultActionGroup()

        group.add(object : AnAction("Regenerate and Propagate") {
            override fun actionPerformed(e: AnActionEvent) {
                object : com.intellij.openapi.progress.Task.Backgroundable(project, "Regenerate $producerId", true) {
                    override fun run(indicator: ProgressIndicator) {
                        val result = project.service<PropagationService>().regenerateProducer(producerId, indicator)
                        ApplicationManager.getApplication().invokeLater {
                            RewriteApprovalFlow.run(project, listOf(result))
                        }
                    }
                }.queue()
            }
        })

        group.add(object : AnAction("Explain Freshness…") {
            override fun actionPerformed(e: AnActionEvent) {
                ExplainFreshnessDialog(project, producerId).show()
            }
        })

        JBPopupFactory.getInstance().createActionGroupPopup(
            "Acadus: $producerId", group,
            com.intellij.openapi.actionSystem.DataContext.EMPTY_CONTEXT,
            JBPopupFactory.ActionSelectionAid.SPEEDSEARCH, false
        ).show(com.intellij.ui.awt.RelativePoint(mouseEvent))
    }
}
