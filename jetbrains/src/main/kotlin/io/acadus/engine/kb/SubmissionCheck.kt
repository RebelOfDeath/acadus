package io.acadus.engine.kb

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.adapters.kb.SubmissionFinding
import io.acadus.adapters.kb.SubmissionReport
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.ClaimGroundingService
import io.acadus.engine.FingerprintService
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.StalenessDetector
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.engine.latex.LaTeXProjectService
import io.acadus.engine.rules.RuleState
import io.acadus.engine.rules.TextRuleService
import io.acadus.engine.rules.jsTrim
import io.acadus.model.ArtifactKind
import io.acadus.settings.AcadusProjectSettings
import io.acadus.model.StaleReason
import java.io.File

/**
 * What the Check Before Submission action and the `acadus_submission_check` tool share. acadus-kb checks the
 * manuscript and its PDF against a venue's rules. It does not know the project's graph, so this adds the
 * `results` findings: values that differ from their result, stale results the paper shows, and text rules.
 */
object SubmissionCheck {

    const val NO_ROOT = "No LaTeX root document found (a .tex file with \\documentclass, or a '% !TEX root=' comment)."
    const val NO_COMPILE = "The manuscript did not compile, so the PDF that was checked may be old."
    const val NO_MANIFEST = "The results were not checked, because this folder has no Acadus manifest."
    /** How many artifacts a finding names. */
    private const val NAMED = 8


    /** The manuscript's root document, or null. */
    fun root(project: Project): File? = ReadAction.compute<String?, RuntimeException> {
        project.service<LaTeXProjectService>().findRootDocument()?.path
    }?.let(::File)

    /**
     * Saves all documents, compiles when [compile] and the PDF of the root document is missing or out of date,
     * runs acadus-kb on [tex] (the root document when null) and adds the `results` findings. Call on a background
     * thread. Throws [KnowledgeBaseException] with a message to show as it is.
     */
    fun run(
        project: Project,
        venue: String? = null,
        tex: File? = null,
        offline: Boolean = false,
        compile: Boolean = true,
        indicator: ProgressIndicator? = null
    ): SubmissionReport {
        val kb = KnowledgeBaseService.getInstance(project)
        kb.submitCheckProblem()?.let { throw KnowledgeBaseException(it) }
        val root = root(project)
        val file = tex ?: root ?: throw KnowledgeBaseException(NO_ROOT)
        if (!file.isFile) throw KnowledgeBaseException("No such file: ${file.path}")
        ApplicationManager.getApplication().invokeAndWait { FileDocumentManager.getInstance().saveAllDocuments() }

        val notes = mutableListOf<String>()
        if (compile && indicator != null && root != null && file.canonicalFile == root.canonicalFile) {
            val pdf = project.service<LaTeXPdfSyncService>()
            if (pdf.findPdfPath() == null || !pdf.isPdfCurrent()) {
                indicator.text = "Compiling the manuscript..."
                val result = pdf.compileBlocking(indicator)
                if (result == null) notes += "A compile was already running, so the PDF that was checked may be old."
                else if (!result.success) notes += NO_COMPILE
            }
        }
        indicator?.text = "Checking the manuscript against the venue's rules..."
        val report = kb.submitCheck(file, venue, offline, indicator)
        if (!AcadusProjectDetector.hasManifest(project)) return report.plus(emptyList(), notes + NO_MANIFEST)
        val results = Results(project, report)
        results.collect()
        return report.plus(results.findings, notes + results.notes)
    }

    /** The findings the project's graph gives, with files relative to the report's folder. */
    private class Results(private val project: Project, private val report: SubmissionReport) {
        val findings = mutableListOf<SubmissionFinding>()
        val notes = mutableListOf<String>()

        private val base = File(project.basePath.orEmpty())
        private val folder = File(report.project).canonicalFile

        fun collect() {
            val graph = project.service<ProvenanceGraphService>()
            val differing = mutableSetOf<String>()
            for (problem in project.service<ClaimGroundingService>().verifyValues()) {
                val binding = problem.binding
                differing += binding.artifactId
                add(
                    "value-differs", SubmissionReport.WRONG,
                    "The text shows ${problem.actual} for ${binding.artifactId}, and the result is ${problem.expected}.",
                    binding.manuscriptPath, lineAt(binding.manuscriptPath, binding.startOffset)
                )
            }
            // One finding for each reason: a paper whose runs are not recorded would otherwise have one for every value.
            val stale = project.service<StalenessDetector>().allStale()
                .filter { it.reason != StaleReason.NONE && it.artifactId !in differing }
                // A result the paper does not show does not matter to the submission.
                .mapNotNull { status -> graph.bindingsForArtifact(status.artifactId).firstOrNull()?.let { status to it } }
                .groupBy { it.first.reason }
            for ((reason, shown) in stale) {
                val (label, one, many) = when (reason) {
                    StaleReason.INPUT_CHANGED -> Triple(SubmissionReport.LOOKS_WRONG, "its inputs changed after it was produced", "their inputs changed after they were produced")
                    StaleReason.OUTPUT_DRIFTED -> Triple(SubmissionReport.LOOKS_WRONG, "its output file changed after the run that was recorded", "their output files changed after the runs that were recorded")
                    StaleReason.VALUE_MISMATCH -> Triple(SubmissionReport.LOOKS_WRONG, "the value shown differs from the result", "the values shown differ from the results")
                    StaleReason.OUTPUT_MISSING -> Triple(SubmissionReport.COULD_NOT_VERIFY, "its output file is missing", "their output files are missing")
                    StaleReason.NEVER_PRODUCED -> Triple(SubmissionReport.COULD_NOT_VERIFY, "no run of it is recorded", "no run of them is recorded")
                    StaleReason.FINGERPRINT_VERSION -> Triple(SubmissionReport.COULD_NOT_VERIFY, "it was recorded with another fingerprint version", "they were recorded with another fingerprint version")
                    StaleReason.NONE -> continue
                }
                val (first, binding) = shown.first()
                val names = shown.take(NAMED).joinToString(", ") { it.first.artifactId }
                val message = if (shown.size == 1) "The paper shows ${first.artifactId}, and $one."
                else "The paper shows ${shown.size} results, and $many: $names" + (if (shown.size > NAMED) " and ${shown.size - NAMED} more" else "") + "."
                add("stale-result", label, message, binding.manuscriptPath, lineAt(binding.manuscriptPath, binding.startOffset))
            }
            typed()
            val rules = project.service<TextRuleService>().check()
            rules.problem?.let { notes += it }
            for (rule in rules.rules) {
                val (code, label) = when (rule.checked.state) {
                    RuleState.BROKEN -> "rule-broken" to SubmissionReport.WRONG
                    RuleState.CANNOT_CHECK -> "rule-untested" to SubmissionReport.COULD_NOT_VERIFY
                    RuleState.INVALID -> "rule-unreadable" to SubmissionReport.COULD_NOT_VERIFY
                    RuleState.NEEDS_REVIEW -> "rule-unreviewed" to SubmissionReport.COULD_NOT_VERIFY
                    RuleState.HOLDS -> continue
                }
                add(code, label, "${jsTrim(rule.checked.comment.rule)}: ${rule.checked.message}", rule.file, rule.line)
            }
        }

        /**
         * The numbers typed by hand in the manuscript's files. Files that a producer writes, the generated values
         * file and a venue's checklist are left out.
         */
        private fun typed() {
            val artifacts = project.service<ProvenanceGraphService>().graph().producers.flatMap { it.artifacts }
            val fingerprints = FingerprintService(project)
            val values = ReadAction.compute<List<Pair<String, String>>, RuntimeException> {
                artifacts.filter { it.kind == ArtifactKind.VALUE }
                    .mapNotNull { a -> fingerprints.extractFormattedValue(a)?.let { a.id to it } }
            }
            if (values.isEmpty()) return
            val written = (artifacts.map { it.path } + AcadusProjectSettings.getInstance(project).generatedValuesPath())
                .map { File(base, it).canonicalFile }.toSet()
            for (relative in report.files) {
                val file = File(folder, relative).canonicalFile
                if (file in written || file.name.contains("checklist", ignoreCase = true)) continue
                val path = if (file.startsWith(base.canonicalFile)) file.toRelativeString(base.canonicalFile) else continue
                val found = TypedNumbers.scan(text(path) ?: continue, values)
                for (typed in found.typed) {
                    add(
                        "typed-number", SubmissionReport.LOOKS_WRONG,
                        "${typed.number} is typed by hand and equals the value of ${typed.ids.take(NAMED).joinToString(", ")}. A new run will not change it.",
                        path, typed.line
                    )
                }
                for (table in found.tables) {
                    val rest = table.count - table.first.size
                    val numbers = if (table.count == 1) "decimal number that matches" else "decimal numbers that match"
                    add(
                        "untracked-numbers", SubmissionReport.COULD_NOT_VERIFY,
                        "A table has ${table.count} $numbers no tracked value: ${table.first.joinToString(", ")}" +
                            (if (rest > 0) " and $rest more" else "") + ".",
                        path, table.line
                    )
                }
            }
        }

        private fun add(code: String, label: String, message: String, path: String, line: Int?) {
            val file = File(base, path).canonicalFile
            val relative = if (file.startsWith(folder)) file.toRelativeString(folder).replace(File.separatorChar, '/') else file.path
            findings += SubmissionFinding(
                check = "results", code = code, label = label, message = message,
                ruleText = "Acadus has no recorded rule of ${report.shortName} for this.", ruleUrl = report.guide,
                file = relative, line = line, evidence = line?.let { lineText(path, it) }
            )
        }

        private fun text(path: String): String? = ReadAction.compute<String?, RuntimeException> {
            val file = File(base, path)
            val virtual = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByIoFile(file)
            virtual?.let { FileDocumentManager.getInstance().getCachedDocument(it)?.text }
                ?: runCatching { file.readText() }.getOrNull()
        }

        private fun lineAt(path: String, offset: Int): Int? {
            val text = text(path) ?: return null
            return if (offset !in 0..text.length) null else text.substring(0, offset).count { it == '\n' } + 1
        }

        private fun lineText(path: String, line: Int): String? =
            text(path)?.lineSequence()?.elementAtOrNull(line - 1)?.trim()?.take(300)?.takeIf { it.isNotEmpty() }
    }
}
