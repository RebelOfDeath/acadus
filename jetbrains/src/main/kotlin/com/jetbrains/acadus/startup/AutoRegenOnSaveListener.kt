package com.jetbrains.acadus.startup

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManagerListener
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.ProjectManager
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.RunRecords
import com.jetbrains.acadus.model.StaleReason
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.ui.RewriteApprovalFlow
import kotlinx.serialization.json.Json
import java.io.File

/**
 * Q3: Opt-in "regenerate on save".
 *
 * When a file is saved, check whether it is an input to any stale producer.
 * If the setting is on and the producer's most recent run took under [autoRegenMaxSeconds],
 * queue a background regeneration + rewrite approval.
 *
 * Deterministic long-running training scripts are never auto-regenerated: that requires
 * the user to have opted in AND the producer to have proven it runs fast.
 */
class AutoRegenOnSaveListener : FileDocumentManagerListener {

    private val json = Json { ignoreUnknownKeys = true }

    override fun beforeDocumentSaving(document: com.intellij.openapi.editor.Document) {
        val settings = AcadusSettings.getInstance().state
        if (!settings.autoRegenOnSave) return

        val maxMs = settings.autoRegenMaxSeconds * 1_000L

        for (project in ProjectManager.getInstance().openProjects) {
            if (project.isDisposed) continue
            handleSave(document, project, maxMs)
        }
    }

    private fun handleSave(document: com.intellij.openapi.editor.Document, project: Project, maxMs: Long) {
        val vf = com.intellij.openapi.fileEditor.FileDocumentManager.getInstance()
            .getFile(document) ?: return
        val basePath = project.basePath ?: return

        val relPath = if (vf.path.startsWith(basePath))
            com.intellij.openapi.util.io.FileUtil.toSystemIndependentName(
                vf.path.removePrefix(basePath).removePrefix("/")
            ) else return

        val graphService = project.service<ProvenanceGraphService>()
        val affectedProducerIds = graphService.dependentsOf(relPath)
        if (affectedProducerIds.isEmpty()) return

        val detector = project.service<StalenessDetector>()
        val fastStaleProducers = affectedProducerIds.filter { producerId ->
            val isStale = graphService.graph().producers
                .firstOrNull { it.id == producerId }
                ?.artifacts
                ?.any { detector.statusFor(it.id).reason != StaleReason.NONE }
                ?: false
            isStale && lastRunDurationMs(project, producerId) <= maxMs
        }

        if (fastStaleProducers.isEmpty()) return

        val propagation = project.service<PropagationService>()
        ApplicationManager.getApplication().executeOnPooledThread {
            for (producerId in fastStaleProducers) {
                val result = propagation.regenerateProducer(
                    producerId,
                    com.intellij.openapi.progress.EmptyProgressIndicator()
                )
                ApplicationManager.getApplication().invokeLater {
                    RewriteApprovalFlow.run(project, listOf(result))
                }
            }
        }
    }

    private fun lastRunDurationMs(project: Project, producerId: String): Long {
        val basePath = project.basePath ?: return Long.MAX_VALUE
        val runsDir = File(basePath, ".acadus/runs")
        if (!runsDir.exists()) return Long.MAX_VALUE

        return runsDir.listFiles { f -> f.name.startsWith(producerId) && f.extension == "json" }
            ?.mapNotNull { f -> runCatching { RunRecords.parse(f.readText(), f.nameWithoutExtension) }.getOrNull() }
            ?.filter { it.isFinished }
            ?.sortedByDescending { it.timestamp ?: "" }
            ?.firstOrNull()
            ?.durationMs
            ?: Long.MAX_VALUE
    }
}
