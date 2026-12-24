package io.acadus.startup

import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.editor.Document
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileDocumentManagerListener
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.ProjectManager
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.util.Alarm
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.rules.TextCheckException
import io.acadus.engine.rules.TextCheckService
import io.acadus.settings.AcadusSettings
import io.acadus.settings.RulesFindClaims
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.TextCheckReview
import java.util.concurrent.ConcurrentHashMap

/** Hands a saved `.tex` file to [AutoCheckText] when the setting to find claims is automatic. */
class AutoCheckTextListener : FileDocumentManagerListener {

    override fun beforeDocumentSaving(document: Document) {
        if (AcadusSettings.getInstance().state.rulesFindClaims != RulesFindClaims.AUTOMATIC) return
        val vf = FileDocumentManager.getInstance().getFile(document) ?: return
        if (vf.extension?.lowercase() != "tex" || "\\acadusvalue" !in document.charsSequence) return
        for (project in ProjectManager.getInstance().openProjects) {
            if (project.isDisposed || !AcadusProjectDetector.hasManifest(project)) continue
            val root = project.guessProjectDir() ?: continue
            val path = VfsUtilCore.getRelativePath(vf, root) ?: continue
            project.service<AutoCheckText>().saved(path)
        }
    }
}

/**
 * Checks the text of `.tex` files after they were saved. Off by default, since it calls a model. Only paragraphs
 * that changed are read, and new findings come as one notification with a Review button.
 * TypeScript: `editor/autoCheckText.ts`.
 */
@Service(Service.Level.PROJECT)
class AutoCheckText(private val project: Project) : Disposable {

    private val alarm = Alarm(Alarm.ThreadToUse.SWING_THREAD, this)
    private val pending = LinkedHashSet<String>()

    /** Findings already announced, so that a save does not repeat them. */
    private val announced = ConcurrentHashMap.newKeySet<String>()

    /** Saves that come within [DEBOUNCE_MS] of each other are read together. */
    fun saved(file: String) {
        synchronized(pending) { pending.add(file) }
        alarm.cancelAllRequests()
        alarm.addRequest({ flush() }, DEBOUNCE_MS)
    }

    internal fun flush() {
        val files = synchronized(pending) { pending.toList().also { pending.clear() } }
        for (file in files) {
            object : Task.Backgroundable(project, "Acadus: checking the text of $file", true) {
                override fun run(indicator: ProgressIndicator) = check(file, indicator)
            }.queue()
        }
    }

    private fun check(file: String, indicator: ProgressIndicator) {
        val report = try {
            project.service<TextCheckService>().check(file, indicator)
        } catch (e: TextCheckException) {
            thisLogger().warn("Check text on save failed: ${e.message}")
            return
        }
        report.failures.forEach { thisLogger().warn("Check text on save: $it") }
        val fresh = report.findings.filter { announced.add(it.id) }
        if (fresh.isEmpty() || project.isDisposed) return
        AcadusNotifications.notifyRulesProposed(project, fresh) { review(file) }
    }

    private fun review(file: String) {
        TextCheckReview.task(project) {
            val open = project.service<TextCheckService>().pending().filter { it.file == file }
            ApplicationManager.getApplication().invokeLater({ TextCheckReview.review(project, open) }, project.disposed)
        }
    }

    override fun dispose() {}

    companion object {
        const val DEBOUNCE_MS = 3000
    }
}
