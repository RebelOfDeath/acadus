package io.acadus.engine.latex

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.LatexPdfSync
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * T1/T2/T3: Tracks whether the manuscript PDF is up-to-date with propagated values.
 *
 * Persists `.acadus/latex-state.json` (T1). On trigger (T2): NOTIFY shows a sticky
 * balloon; AUTO queues a compile. Replaces the bare `compileAfterPropagate` flag (T3).
 *
 * Honest limitation: compile-inputs hash covers the values file + root .tex + siblings,
 * not the full `\include` closure. Approximation errs toward over-notifying (safe).
 */
@Service(Service.Level.PROJECT)
class LaTeXPdfSyncService(private val project: Project) {

    @Serializable
    private data class LatexState(
        @SerialName("compile_inputs_hash") val compileInputsHash: String,
        @SerialName("compiled_at_iso") val compiledAtIso: String,
        @SerialName("pdf_path") val pdfPath: String
    )

    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
    private val compiling = AtomicBoolean(false)
    private var lastNotifiedHash: String? = null

    /** Called by PropagationService after writing the values file (T3 entry point). */
    fun onValuesWritten(indicator: ProgressIndicator? = null) {
        ApplicationManager.getApplication().executeOnPooledThread { checkAndAct(indicator) }
    }

    /** Called by VFS listener when a compile input changes. */
    fun onInputChanged() {
        ApplicationManager.getApplication().executeOnPooledThread { checkAndAct(null) }
    }

    private fun checkAndAct(indicator: ProgressIndicator?) {
        val settings = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        val mode = settings.latexPdfSync
        if (mode == LatexPdfSync.OFF) return

        val currentHash = computeCompileInputsHash() ?: return
        val state = loadState()

        if (state != null && state.compileInputsHash == currentHash) return  // already current

        when (mode) {
            LatexPdfSync.NOTIFY -> notifyOutOfDate(currentHash)
            LatexPdfSync.AUTO -> compileIfIdle(indicator)
            LatexPdfSync.OFF -> { /* unreachable */ }
        }
    }

    /** The live "PDF is out of date" notice: a regeneration writes the values file more than once, each with a new hash. */
    private val outOfDate = io.acadus.ui.SingleNotification()

    private fun notifyOutOfDate(currentHash: String) {
        if (lastNotifiedHash == currentHash) return  // don't spam for the same digest
        lastNotifiedHash = currentHash

        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return

        outOfDate.show({ outOfDateNotification(group) }, { it.notify(project) })
    }

    private fun outOfDateNotification(group: com.intellij.notification.NotificationGroup): com.intellij.notification.Notification {
        val notification = group.createNotification(
            "Manuscript PDF is out of date with propagated values",
            "Run LaTeX to get the updated numbers in the PDF.",
            NotificationType.INFORMATION
        )
        notification.addAction(object : com.intellij.openapi.actionSystem.AnAction("Compile now") {
            override fun actionPerformed(e: com.intellij.openapi.actionSystem.AnActionEvent) {
                compileIfIdle(null)
                notification.expire()
            }
        })
        notification.addAction(object : com.intellij.openapi.actionSystem.AnAction("Always compile automatically") {
            override fun actionPerformed(e: com.intellij.openapi.actionSystem.AnActionEvent) {
                AcadusProjectSettings.getInstance(project).state.latexPdfSync = LatexPdfSync.AUTO
                compileIfIdle(null)
                notification.expire()
            }
        })
        return notification
    }

    private fun compileIfIdle(indicator: ProgressIndicator?) {
        if (!compiling.compareAndSet(false, true)) return  // single-flight guard

        object : Task.Backgroundable(project, "Compiling LaTeX manuscript…", false) {
            override fun run(ind: ProgressIndicator) {
                try {
                    compileAndRecord(indicator ?: ind)
                } finally {
                    compiling.set(false)
                }
            }
        }.queue()
    }

    /**
     * Compiles synchronously on the calling (background) thread, with the same bookkeeping as an
     * automatic compile: compile state saved, PDF refreshed, notifications and events published.
     * Returns null when another compile is already running, since the single-flight guard is
     * shared with [compileNow].
     */
    fun compileBlocking(indicator: ProgressIndicator): CompilationResult? {
        if (!compiling.compareAndSet(false, true)) return null
        try {
            return compileAndRecord(indicator)
        } finally {
            compiling.set(false)
        }
    }

    private fun compileAndRecord(indicator: ProgressIndicator): CompilationResult {
        val compilationService = project.service<LaTeXCompilationService>()
        val result = compilationService.compile(indicator)

        if (result.success) {
            computeCompileInputsHash()?.let { saveState(it) }
            refreshPdf()
            outOfDate.expire()
            // If pdflatex produced a PDF but also had errors, report as
            // "compiled with errors" rather than silent success.
            if (result.exitCode == 0) {
                // The preview next to a .tex file (or an open PDF) shows the new pages; a balloon would only repeat that.
                if (!pdfOnScreen()) notifySuccess()
            } else {
                val firstError = result.errors.firstOrNull()?.message ?: "LaTeX errors (PDF still produced)"
                notifySuccessWithWarnings(firstError, result.errors.size)
            }
            // ONB1: mark first successful compile
            io.acadus.settings.AcadusProjectSettings.getInstance(project).state.onboardingCompiled = true
            project.messageBus.syncPublisher(io.acadus.engine.AcadusEvents.TOPIC).pdfStateChanged()
        } else {
            // A failed bibliography step still leaves a (citation-less) PDF; show it, but keep the
            // compile state stale so the next compile retries.
            if (result.pdfProduced) refreshPdf()
            notifyFailure(failureSummary(result))
            project.messageBus.syncPublisher(io.acadus.engine.AcadusEvents.TOPIC)
                .compilationFailed(formatFailureLog(result))
        }
        return result
    }

    // --- T1: compile-state persistence ---

    private fun stateFile(): File {
        val base = project.basePath ?: return File("/dev/null")
        return File(base, ".acadus/latex-state.json")
    }

    private fun loadState(): LatexState? {
        val f = stateFile()
        if (!f.exists()) return null
        return runCatching { json.decodeFromString<LatexState>(f.readText()) }.getOrNull()
    }

    private fun saveState(hash: String) {
        val f = stateFile()
        f.parentFile.mkdirs()
        val pdfPath = findPdfPath() ?: ""
        f.writeText(json.encodeToString(LatexState(hash, java.time.Instant.now().toString(), pdfPath)))
    }

    fun isPdfCurrent(): Boolean {
        val currentHash = computeCompileInputsHash() ?: return true
        val state = loadState()
        return state != null && state.compileInputsHash == currentHash
    }

    fun compileNow() {
        compileIfIdle(null)
    }

    /** True if the root document has a same-named .pdf sibling, or there's no LaTeX manuscript at all. */
    fun hasCompiledPdf(): Boolean {
        val rootDoc = project.service<LaTeXProjectService>().findRootDocument() ?: return true
        val baseName = rootDoc.name.removeSuffix(".tex")
        return rootDoc.parent?.findChild("$baseName.pdf") != null
    }

    /** Invariant: a project with a LaTeX root document should always have a compiled PDF alongside it. */
    fun compileIfPdfMissing() {
        if (!hasCompiledPdf()) compileIfIdle(null)
    }

    /** Opens the manuscript's root document and kicks off a compile; used right after scaffolding. */
    fun openManuscriptAndCompile() {
        val rootDoc = project.service<LaTeXProjectService>().findRootDocument() ?: return
        FileEditorManager.getInstance(project).openFile(rootDoc, true)
        compileIfIdle(null)
    }

    private fun computeCompileInputsHash(): String? {
        val latexProject = project.service<LaTeXProjectService>()
        val rootDoc = latexProject.findRootDocument() ?: return null

        val digest = MessageDigest.getInstance("SHA-256")
        // N3: Hash the full include closure instead of just siblings in the root dir.
        val includedFiles: List<VirtualFile> = ReadAction.compute<List<VirtualFile>, Exception> {
            latexProject.resolveIncludedFiles(rootDoc)
        }
        for (file in includedFiles) {
            val bytes = ReadAction.compute<ByteArray, Exception> { file.contentsToByteArray() }
            digest.update(bytes)
        }
        // Hash the generated values file.
        val valuesPath = AcadusProjectSettings.getInstance(project).generatedValuesPath()
        val valuesFile = project.guessProjectDir()?.findFileByRelativePath(valuesPath)
        if (valuesFile != null) {
            val bytes = ReadAction.compute<ByteArray, Exception> { valuesFile.contentsToByteArray() }
            digest.update(bytes)
        }
        return "sha256:" + digest.digest().joinToString("") { "%02x".format(it) }
    }

    /** The root document's compiled PDF, project-relative when inside the project. */
    fun findPdfPath(): String? {
        val latexProject = project.service<LaTeXProjectService>()
        val rootDoc = latexProject.findRootDocument() ?: return null
        val baseName = rootDoc.name.removeSuffix(".tex")
        val pdfFile = rootDoc.parent?.findChild("$baseName.pdf") ?: return null
        val base = project.basePath ?: return null
        return if (pdfFile.path.startsWith(base)) pdfFile.path.removePrefix(base).removePrefix("/") else pdfFile.path
    }

    private fun refreshPdf() {
        val pdfPath = findPdfPath() ?: return
        val basePath = project.basePath ?: return
        ApplicationManager.getApplication().invokeLater {
            LocalFileSystem.getInstance().refreshAndFindFileByPath("$basePath/$pdfPath")
        }
    }

    private fun pdfOnScreen(): Boolean =
        FileEditorManager.getInstance(project).openFiles.any { it.extension?.lowercase() in setOf("tex", "pdf") }

    private fun notifySuccess() {
        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return
        val pdfPath = findPdfPath()
        val n = group.createNotification("LaTeX compiled successfully", NotificationType.INFORMATION)
        if (pdfPath != null) {
            n.addAction(object : com.intellij.openapi.actionSystem.AnAction("Open PDF") {
                override fun actionPerformed(e: com.intellij.openapi.actionSystem.AnActionEvent) {
                    val basePath = project.basePath ?: return
                    val vf = LocalFileSystem.getInstance().findFileByPath("$basePath/$pdfPath") ?: return
                    FileEditorManager.getInstance(project).openFile(vf, true)
                }
            })
        }
        n.notify(project)
    }

    private fun notifySuccessWithWarnings(firstError: String, errorCount: Int) {
        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return
        val count = if (errorCount > 1) " ($errorCount errors)" else ""
        val n = group.createNotification(
            "LaTeX compiled with errors$count, PDF updated",
            firstError,
            NotificationType.WARNING
        )
        val pdfPath = findPdfPath()
        if (pdfPath != null) {
            n.addAction(object : com.intellij.openapi.actionSystem.AnAction("Open PDF") {
                override fun actionPerformed(e: com.intellij.openapi.actionSystem.AnActionEvent) {
                    val basePath = project.basePath ?: return
                    val vf = LocalFileSystem.getInstance().findFileByPath("$basePath/$pdfPath") ?: return
                    FileEditorManager.getInstance(project).openFile(vf, true)
                }
            })
        }
        n.notify(project)
    }

    private fun formatFailureLog(result: CompilationResult): String = buildString {
        if (result.errors.isNotEmpty()) {
            appendLine("Errors:")
            for (e in result.errors) {
                appendLine("Line ${e.line}: ${e.message}")
            }
            appendLine()
        }
        appendLine("--- stdout ---")
        appendLine(result.stdout.ifBlank { "(empty)" })
        if (result.stderr.isNotBlank()) {
            appendLine()
            appendLine("--- stderr ---")
            appendLine(result.stderr)
        }
    }

    private fun notifyFailure(error: String) {
        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return
        val notification = group.createNotification("LaTeX compilation failed", error, NotificationType.ERROR)
        notification.addAction(com.intellij.notification.NotificationAction.createSimple("Show log") { openCompileLog() })
        notification.notify(project)
    }

    /** The root document's .log, where TeX writes the full story of a failed run. */
    private fun openCompileLog() {
        val root = com.intellij.openapi.application.runReadAction { project.service<LaTeXProjectService>().findRootDocument() } ?: return
        val log = com.intellij.openapi.vfs.LocalFileSystem.getInstance()
            .refreshAndFindFileByPath(root.parent.path + "/" + root.nameWithoutExtension + ".log") ?: return
        com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project).openFile(log, true)
    }

    companion object {
        /**
         * One line that says why the compile failed. latexmk's own last words ("Sometimes, the -f
         * option can be used...") say nothing, so prefer a parsed error, then TeX's "! ..." line
         * with the line number after it, then any stderr line that mentions an error.
         */
        internal fun failureSummary(result: CompilationResult): String {
            result.errors.firstOrNull()?.let { e -> return (e.line?.let { "Line $it: " } ?: "") + e.message }
            val out = (result.stdout + "\n" + result.stderr).lines()
            val bang = out.indexOfFirst { it.startsWith("! ") }
            if (bang >= 0) {
                val where = out.drop(bang + 1).take(6).firstOrNull { Regex("^l\\.\\d+").containsMatchIn(it) }
                    ?.let { Regex("^l\\.(\\d+)").find(it)?.groupValues?.get(1) }
                return (where?.let { "Line $it: " } ?: "") + out[bang].removePrefix("! ").trim()
            }
            val noise = listOf("Sometimes, the -f option", "Use the -f option", "Collected error summary")
            return result.stderr.lines().map { it.trim() }
                .filter { line -> line.isNotEmpty() && noise.none { line.contains(it) } }
                .let { lines -> lines.firstOrNull { it.contains("error", ignoreCase = true) || it.contains("failed", ignoreCase = true) } ?: lines.firstOrNull() }
                ?: "LaTeX did not produce a PDF; open the log for details."
        }
    }
}
