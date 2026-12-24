package io.acadus.engine.rules

import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.engine.AcadusEvents
import io.acadus.engine.FingerprintService
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.latex.TexFiles
import io.acadus.model.ArtifactDecl
import io.acadus.model.ArtifactKind
import java.io.File

/** A checked rule with its place in the project: [file] is relative to it, with `/`, and [line] is 1-based. */
data class LocatedRule(val file: String, val line: Int, val checked: CheckedRule) {
    /** The entry that accepting the rule records; null for a rule that cannot be accepted. */
    val entry: AcceptedRule?
        get() {
            if (checked.state == RuleState.INVALID) return null
            return AcceptedRule(checked.canonical ?: return null, checked.fingerprint ?: return null)
        }
}

/** [problem] says why `.acadus/rules.json` could not be read, if it could not. */
class RuleReport(val rules: List<LocatedRule>, val problem: String?)

/**
 * Tests the rules that the manuscript states about its values (`% acadus:holds a < b`), and keeps which rule a
 * person accepted for which sentence. It reads the values from the result files and never calls a model.
 * TypeScript: `rules/TextRuleService.ts`.
 */
@Service(Service.Level.PROJECT)
class TextRuleService(private val project: Project) {

    private val store: RuleStore? get() = project.basePath?.let { RuleStore(File(it)) }

    private fun artifacts(): List<ArtifactDecl> =
        project.service<ProvenanceGraphService>().graph().producers.flatMap { it.artifacts }.distinctBy { it.id }

    /** The current values of every declared artifact and the accepted rules, for [RuleChecker.check]. */
    fun context(): RuleContext = contextAndProblem().first

    private fun contextAndProblem(): Pair<RuleContext, String?> {
        val fingerprints = FingerprintService(project)
        val values = artifacts().associate { artifact ->
            artifact.id to if (artifact.kind == ArtifactKind.FIGURE) {
                RuleValue.Figure
            } else {
                val raw = orNull { fingerprints.extractRawValue(artifact) }
                if (raw == null) RuleValue.Missing
                else RuleValue.Value(raw, orNull { fingerprints.extractFormattedValue(artifact) } ?: raw)
            }
        }
        val stored = store?.read() ?: StoredRules(emptyList(), null)
        return RuleContext({ values[it] ?: RuleValue.Unknown }, stored.accepted, values.keys.toList()) to stored.problem
    }

    private fun <T> orNull(block: () -> T?): T? = try {
        block()
    } catch (e: ProcessCanceledException) {
        throw e
    } catch (_: Exception) {
        null
    }

    /** Test every rule of the manuscript as the editor shows it, unsaved text included. */
    fun check(): RuleReport {
        refresh()
        val texts = texts()
        val (context, problem) = contextAndProblem()
        val rules = texts.flatMap { (file, text) ->
            RuleChecker.check(text, context).map { LocatedRule(file, RuleSentences.lineAt(text, it.comment.commentStart), it) }
        }
        return RuleReport(rules, if (rules.isEmpty()) null else problem)
    }

    /**
     * Record that a person accepted rules for their sentences as they are now. [select] picks from the rules that
     * can be accepted: those that can be read and stand above a sentence. Returns the accepted ones. Throws
     * [RuleStoreException] when `.acadus/rules.json` cannot be read.
     */
    fun accept(select: (LocatedRule) -> Boolean): List<LocatedRule> {
        val rules = check().rules
        val chosen = rules.filter { it.entry != null && select(it) }
        val store = store ?: return emptyList()
        store.accept(chosen.mapNotNull { it.entry }, rules.mapNotNull { it.entry })
        if (chosen.isNotEmpty()) {
            LocalFileSystem.getInstance().refreshIoFiles(listOf(store.file), true, false, null)
            changed()
        }
        return chosen
    }

    private fun changed() {
        val publish = Runnable {
            if (project.isDisposed) return@Runnable
            project.messageBus.syncPublisher(AcadusEvents.TOPIC).rulesChanged()
            DaemonCodeAnalyzer.getInstance(project).restart()
        }
        val application = ApplicationManager.getApplication()
        if (application.isDispatchThread) publish.run() else application.invokeLater(publish)
    }

    /**
     * Takes in what changed on disk in the manuscript and the result files, since a script or an agent may have
     * written them while the IDE had no focus. Only from a background thread that holds no read lock.
     */
    internal fun refresh() {
        val application = ApplicationManager.getApplication()
        if (application.isDispatchThread || application.isReadAccessAllowed) return
        val root = project.guessProjectDir()?.takeIf { it.isInLocalFileSystem } ?: return
        val local = LocalFileSystem.getInstance()
        val results = artifacts().filter { it.kind == ArtifactKind.VALUE }
            .mapNotNull { local.refreshAndFindFileByPath("${root.path}/${it.path}") }
        val files: List<VirtualFile> = TexFiles.getInstance(project).all() + results
        if (files.isNotEmpty()) VfsUtil.markDirtyAndRefresh(false, false, false, *files.toTypedArray())
    }

    /** The `.tex` files that state rules, with their text. */
    private fun texts(): List<Pair<String, String>> = texts { true }.filter { "acadus:holds" in it.second }

    /** The `.tex` files whose path relative to the project [wanted] takes, with their text as the editor has it. */
    internal fun texts(wanted: (String) -> Boolean): List<Pair<String, String>> =
        ReadAction.compute<List<Pair<String, String>>, RuntimeException> {
            val root = project.guessProjectDir() ?: return@compute emptyList()
            TexFiles.getInstance(project).all().mapNotNull { file ->
                val path = VfsUtilCore.getRelativePath(file, root) ?: file.path
                if (!wanted(path)) return@mapNotNull null
                val text = FileDocumentManager.getInstance().getCachedDocument(file)?.text
                    ?: orNull { VfsUtilCore.loadText(file) }
                    ?: ""
                path to text
            }
        }
}
