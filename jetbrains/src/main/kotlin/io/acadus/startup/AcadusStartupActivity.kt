package io.acadus.startup

import com.intellij.ide.plugins.PluginManagerCore
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.ex.ActionUtil
import com.intellij.openapi.components.service
import com.intellij.openapi.extensions.PluginId
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.startup.ProjectActivity
import com.intellij.openapi.vfs.VirtualFileManager
import io.acadus.engine.AcadusEvents
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.StalenessDetector
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusSettings
import java.io.File

/** The first-run wizard shows once per install, in the first project that has an Acadus manifest. */
internal fun shouldShowSetupWizard(hasManifest: Boolean, alreadyShown: Boolean): Boolean = hasManifest && !alreadyShown

class AcadusStartupActivity : ProjectActivity {

    override suspend fun execute(project: Project) {
        project.messageBus.connect().subscribe(
            VirtualFileManager.VFS_CHANGES,
            AcadusVfsListener(project)
        )

        // A project without a manifest has nothing to track: no graph, no staleness pass, no
        // compile. It only gets the suggestions, and the VFS listener starts the work once a
        // manifest appears.
        if (!AcadusProjectDetector.hasManifest(project)) {
            maybePromptInit(project)
            maybeSuggestTexify(project)
            // No setup wizard here: a modal on opening any project after installing the plugin is in the way
            // of work that has nothing to do with Acadus. It waits for a project that uses Acadus.
            return
        }

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val stale = project.service<StalenessDetector>().allStale()

        project.messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
        if (stale.isNotEmpty()) {
            project.messageBus.syncPublisher(AcadusEvents.TOPIC).stalenessChanged(stale)
        }

        // Runs that were still going when the IDE closed (or that a terminal started) are followed again.
        project.service<io.acadus.adapters.exp.RunMonitorService>().resumeInFlightAsync()
        project.service<io.acadus.adapters.exp.ExperimentService>().resumeInFlightAsync()

        // W4: suggest Acadus initialisation for projects that look like research repos.
        maybePromptInit(project)

        // Suggest TeXiFy if the project has .tex files but TeXiFy is not installed.
        maybeSuggestTexify(project)

        // Hint that propagation needs to run if the manuscript references \acadusvalue
        // but the generated values file has never been written.
        maybePromptMissingValuesFile(project, graphService)

        maybeScheduleOverleafAutoPull(project)

        maybeShowSetupWizard(project)

        // Invariant: a project with a LaTeX manuscript should always have a compiled PDF next to
        // it (e.g. a teammate cloning the repo fresh, where the PDF was gitignored or never built
        // locally). Silent; no dialog, no dismissible flag, just keeps the invariant true.
        maybeCompileIfNoPdf(project)
    }

    private fun maybeCompileIfNoPdf(project: Project) {
        val application = com.intellij.openapi.application.ApplicationManager.getApplication()
        if (application.isUnitTestMode || application.isHeadlessEnvironment) return

        project.service<io.acadus.engine.latex.LaTeXPdfSyncService>().compileIfPdfMissing()
    }

    /**
     * Shows the first-run setup wizard at most once per install (app-level flag, not per-project)
     * so re-opening or switching projects never re-prompts.
     */
    private fun maybeShowSetupWizard(project: Project) {
        val application = com.intellij.openapi.application.ApplicationManager.getApplication()
        if (application.isUnitTestMode || application.isHeadlessEnvironment) return

        val settings = AcadusSettings.getInstance()
        if (!shouldShowSetupWizard(AcadusProjectDetector.hasManifest(project), settings.state.setupWizardShown)) return
        settings.state.setupWizardShown = true

        application.invokeLater {
            if (!project.isDisposed) {
                io.acadus.ui.AcadusSetupWizardDialog(project).show()
            }
        }
    }

    /** Arms a periodic background pull if the project is connected to Overleaf and opted in. */
    private fun maybeScheduleOverleafAutoPull(project: Project) {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        if (ps.overleafRemoteUrl.isBlank() || ps.overleafAutoPullMinutes <= 0) return
        OverleafAutoPullScheduler(project, ps.overleafAutoPullMinutes).start()
    }

    /**
     * W4: Non-sticky notification when the project has Python + LaTeX but no .acadus directory.
     * Respects the "don't ask" flag stored in AcadusProjectSettings.
     */
    private fun maybePromptInit(project: Project) {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        if (ps.doNotAskAboutInit) return

        val basePath = project.basePath ?: return
        val baseDir = File(basePath)
        if (AcadusProjectDetector.hasManifest(project)) return  // already initialised; a linked knowledge base alone also creates .acadus/

        val hasPy = baseDir.walkTopDown().maxDepth(3).any { it.extension == "py" }
        val hasMsDoc = baseDir.walkTopDown().maxDepth(3).any { it.extension == "tex" }
        if (!hasPy || !hasMsDoc) return

        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return

        val notification = group.createNotification(
            "This looks like a research project. Set up Acadus?",
            "Acadus tracks provenance between your Python scripts and your manuscript.",
            NotificationType.INFORMATION
        )
        notification.addAction(object : AnAction("Initialize…") {
            override fun actionPerformed(e: AnActionEvent) {
                notification.expire()
                com.intellij.openapi.actionSystem.ActionManager.getInstance()
                    .getAction("Acadus.InitializeProject")
                    ?.let { ActionUtil.performAction(it, e) }
            }
        })
        notification.addAction(object : AnAction("Don't ask for this project") {
            override fun actionPerformed(e: AnActionEvent) {
                ps.doNotAskAboutInit = true
                notification.expire()
            }
        })
        notification.notify(project)
    }

    /**
     * If the project has .tex files and TeXiFy IDEA is not installed, show a one-time
     * suggestion. TeXiFy adds gutter markers, inspections, and inlay hints in .tex editors;
     * the PDF preview and SyncTeX work without it.
     *
     * We suggest but never require; the PDF preview and SyncTeX work without TeXiFy installed.
     */
    private fun maybeSuggestTexify(project: Project) {
        val texifyId = PluginId.getId("nl.rubensten.texifyidea")
        if (PluginManagerCore.isPluginInstalled(texifyId)) return

        val ps = AcadusProjectSettings.getInstance(project).state
        if (ps.texifySuggestionDismissed) return

        val basePath = project.basePath ?: return
        val hasTexFiles = File(basePath).walkTopDown().maxDepth(4).any { it.extension == "tex" }
        if (!hasTexFiles) return

        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return

        val notification = group.createNotification(
            "Install TeXiFy IDEA for full LaTeX support",
            "TeXiFy adds gutter markers, inspections, and value hints in .tex editors. The PDF preview works without it.",
            NotificationType.INFORMATION
        )
        notification.addAction(object : AnAction("Install TeXiFy IDEA") {
            override fun actionPerformed(e: AnActionEvent) {
                notification.expire()
                com.intellij.ide.BrowserUtil.browse("https://plugins.jetbrains.com/plugin/9473-texify-idea")
            }
        })
        notification.addAction(object : AnAction("Don't show again") {
            override fun actionPerformed(e: AnActionEvent) {
                ps.texifySuggestionDismissed = true
                notification.expire()
            }
        })
        notification.notify(project)
    }

    /**
     * Hint for the common "just initialised, never propagated" state: the manuscript already
     * has LaTeX bindings and the graph has producers, but the generated values file (e.g.
     * acadus-values.tex) doesn't exist yet, so every \acadusvalue{...} reference resolves to
     * an unresolved placeholder. Offers a one-click fix via the existing regenerate action.
     */
    private fun maybePromptMissingValuesFile(project: Project, graphService: ProvenanceGraphService) {
        val ps = AcadusProjectSettings.getInstance(project).state
        if (ps.missingValuesFileDismissed) return

        val graph = graphService.graph()
        val hasLatexBindings = graph.bindings.any {
            it.manuscriptPath.substringAfterLast('.', "").lowercase() == "tex"
        }
        if (!hasLatexBindings || graph.producers.isEmpty()) return

        val valuesPath = AcadusProjectSettings.getInstance(project).generatedValuesPath()
        val baseDir = project.guessProjectDir() ?: return
        if (baseDir.findFileByRelativePath(valuesPath) != null) return

        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return

        val notification = group.createNotification(
            "Acadus values file not generated yet",
            "Your manuscript references \\acadusvalue{...}, but $valuesPath " +
                "doesn't exist, so those references show as placeholders. Run propagation to generate it.",
            NotificationType.WARNING
        )
        notification.addAction(object : AnAction("Generate Now") {
            override fun actionPerformed(e: AnActionEvent) {
                notification.expire()
                com.intellij.openapi.actionSystem.ActionManager.getInstance()
                    .getAction("Acadus.RegenerateAllStale")
                    ?.let { ActionUtil.performAction(it, e) }
            }
        })
        notification.addAction(object : AnAction("Don't ask for this project") {
            override fun actionPerformed(e: AnActionEvent) {
                ps.missingValuesFileDismissed = true
                notification.expire()
            }
        })
        notification.notify(project)
    }
}
