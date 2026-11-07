package com.jetbrains.acadus.startup

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileContentChangeEvent
import com.intellij.openapi.vfs.newvfs.events.VFileCreateEvent
import com.intellij.openapi.vfs.newvfs.events.VFileDeleteEvent
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.openapi.util.io.FileUtil
import com.intellij.util.Alarm
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.AcadusProjectDetector
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector

class AcadusVfsListener(private val project: Project) : BulkFileListener {

    private val alarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, project)
    private val pendingPaths = mutableSetOf<String>()

    override fun after(events: List<VFileEvent>) {
        if (project.isDisposed) return

        val basePath = project.basePath ?: return
        val changedPaths = mutableSetOf<String>()

        for (event in events) {
            val path = when (event) {
                is VFileContentChangeEvent -> event.file.path
                is VFileCreateEvent -> event.path
                is VFileDeleteEvent -> event.file.path
                else -> continue
            }

            // Q4: normalize to forward slashes so comparisons work on Windows too.
            val normalPath = FileUtil.toSystemIndependentName(path)
            val normalBase = FileUtil.toSystemIndependentName(basePath)
            if (!normalPath.startsWith(normalBase)) continue
            // Skip plugin-owned churn files that should never trigger staleness recomputation.
            // manifest.yaml and acadus.conf are deliberately allowed through so edits rebuild the graph.
            val rel = normalPath.removePrefix(normalBase).removePrefix("/")
            if (rel == ".acadus/graph.json" ||
                rel == ".acadus/latex-state.json" ||
                rel.startsWith(".acadus/runs/") ||
                rel.startsWith(".acadus/exports/") ||
                rel.startsWith(".acadus/agent-jobs/")
            ) continue

            changedPaths.add(rel)
        }

        if (changedPaths.isEmpty()) return
        // Nothing to track until the project has a manifest; its creation starts the work.
        if (AcadusProjectDetector.MANIFEST !in changedPaths && !AcadusProjectDetector.hasManifest(project)) return

        synchronized(pendingPaths) {
            pendingPaths.addAll(changedPaths)
        }

        alarm.cancelAllRequests()
        alarm.addRequest({
            processChanges()
        }, 300)
    }

    private fun processChanges() {
        if (project.isDisposed) return

        val paths: Set<String>
        synchronized(pendingPaths) {
            paths = pendingPaths.toSet()
            pendingPaths.clear()
        }

        if (paths.isEmpty()) return

        val graphService = project.service<ProvenanceGraphService>()
        val affectedProducerIds = paths.flatMap { graphService.affectedBy(it) }.toSet()

        val hasManuscriptChange = paths.any { it.endsWith(".tex") }
        // The graph reads the manifest and the AI config under .acadus/ (run records are filtered
        // out above); experiment state, plans, and other files there do not change it.
        val hasManifestChange = paths.any { it == AcadusProjectDetector.MANIFEST || it == ".acadus/acadus.conf" }

        if (hasManuscriptChange || hasManifestChange) {
            graphService.rebuild()
            ApplicationManager.getApplication().invokeLater {
                if (!project.isDisposed) {
                    project.messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
                }
            }
        }

        val hasTexChange = paths.any { it.endsWith(".tex") || it.endsWith(".sty") }
        if (hasTexChange) {
            try {
                project.service<com.jetbrains.acadus.engine.latex.LaTeXPdfSyncService>().onInputChanged()
            } catch (_: Exception) { }
        }

        if (affectedProducerIds.isNotEmpty()) {
            val detector = project.service<StalenessDetector>()
            val stale = detector.recomputeAfterChange(paths)

            ApplicationManager.getApplication().invokeLater {
                if (!project.isDisposed) {
                    project.messageBus.syncPublisher(AcadusEvents.TOPIC).stalenessChanged(stale)
                }
            }
        }
    }
}
