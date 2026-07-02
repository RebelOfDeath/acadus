package com.jetbrains.acadus.ui

import com.intellij.codeInsight.daemon.LineMarkerInfo
import com.intellij.codeInsight.daemon.LineMarkerProvider
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.psi.PsiElement
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.AcadusIcons
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason
import java.awt.event.MouseEvent

class ProvenanceLineMarkerProvider : LineMarkerProvider {

    companion object {
        private val ANCHOR_PATTERN = Regex("""<!--\s*acadus:(figure|value)\s+id=([A-Za-z0-9_]+)\s*-->""")
    }

    override fun getLineMarkerInfo(element: PsiElement): LineMarkerInfo<*>? {
        if (element.firstChild != null) return null

        val text = element.text
        val match = ANCHOR_PATTERN.find(text) ?: return null
        val artifactId = match.groupValues[2]

        val project = element.project
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId) ?: return null

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor(artifactId)

        val isStale = status.reason != StaleReason.NONE
        val icon = if (isStale) AcadusIcons.GutterStale else AcadusIcons.GutterFresh

        val fingerprint = graphService.graph().fingerprints[producer.id]
        val tooltip = buildString {
            append(AcadusBundle.message("provenance.producedBy", producer.script))
            append("\n")
            append(AcadusBundle.message("provenance.inputs", producer.inputs.joinToString(", ")))
            val artifact = producer.artifacts.firstOrNull { it.id == artifactId }
            if (artifact != null) {
                append("\n")
                append(AcadusBundle.message("provenance.output", artifact.path))
            }
            if (fingerprint != null) {
                val commit = fingerprint.producedAtCommit ?: "unknown"
                val dirtyMarker = if (fingerprint.producedDirty) " ${AcadusBundle.message("provenance.dirtyTree")}" else ""
                append("\n")
                append(AcadusBundle.message("provenance.commit", commit + dirtyMarker))
                if (fingerprint.producedAtIso != null) {
                    append("\n")
                    append(AcadusBundle.message("provenance.timestamp", fingerprint.producedAtIso))
                }
            }
            if (isStale) {
                append("\n\n")
                append(when (status.reason) {
                    StaleReason.INPUT_CHANGED -> AcadusBundle.message("stale.inputChanged")
                    StaleReason.OUTPUT_MISSING -> AcadusBundle.message("stale.outputMissing")
                    StaleReason.NEVER_PRODUCED -> AcadusBundle.message("stale.neverProduced")
                    StaleReason.VALUE_MISMATCH -> AcadusBundle.message("stale.valueMismatch")
                    StaleReason.OUTPUT_DRIFTED -> AcadusBundle.message("stale.outputDrifted")
                    StaleReason.NONE -> ""
                })
            }
        }

        // U4: navigation handler shows a popup menu on gutter icon click.
        val navHandler = com.intellij.codeInsight.daemon.GutterIconNavigationHandler<PsiElement> { mouseEvent, _ ->
            showGutterMenu(mouseEvent, artifactId, producer.id, producer.script, project)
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

    private fun showGutterMenu(
        mouseEvent: MouseEvent,
        artifactId: String,
        producerId: String,
        scriptPath: String,
        project: com.intellij.openapi.project.Project
    ) {
        val group = DefaultActionGroup()

        group.add(object : AnAction("Regenerate and Propagate") {
            override fun actionPerformed(e: AnActionEvent) {
                object : com.intellij.openapi.progress.Task.Backgroundable(project, "Regenerate", true) {
                    override fun run(indicator: com.intellij.openapi.progress.ProgressIndicator) {
                        val result = project.service<PropagationService>().regenerateProducer(producerId, indicator)
                        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
                            RewriteApprovalFlow.run(project, listOf(result))
                        }
                    }
                }.queue()
            }
        })

        group.add(object : AnAction("Go to Producing Script") {
            override fun actionPerformed(e: AnActionEvent) {
                val basePath = project.basePath ?: return
                val vf = LocalFileSystem.getInstance().findFileByPath("$basePath/$scriptPath") ?: return
                FileEditorManager.getInstance(project).openTextEditor(
                    OpenFileDescriptor(project, vf), true
                )
            }
        })

        group.add(object : AnAction("Explain Freshness…") {
            override fun actionPerformed(e: AnActionEvent) {
                ExplainFreshnessDialog(project, producerId).show()
            }
        })

        val popup = JBPopupFactory.getInstance().createActionGroupPopup(
            "Acadus: $artifactId", group,
            com.intellij.openapi.actionSystem.DataContext.EMPTY_CONTEXT,
            JBPopupFactory.ActionSelectionAid.SPEEDSEARCH, false
        )
        popup.show(com.intellij.ui.awt.RelativePoint(mouseEvent))
    }
}
