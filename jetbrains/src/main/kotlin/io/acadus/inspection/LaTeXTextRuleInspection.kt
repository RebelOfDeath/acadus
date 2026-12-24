package io.acadus.inspection

import com.intellij.codeInsight.intention.preview.IntentionPreviewInfo
import com.intellij.codeInspection.InspectionManager
import com.intellij.codeInspection.LocalInspectionTool
import com.intellij.codeInspection.LocalQuickFix
import com.intellij.codeInspection.ProblemDescriptor
import com.intellij.codeInspection.ProblemHighlightType
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.psi.PsiFile
import io.acadus.AcadusBundle
import io.acadus.engine.rules.CheckedRule
import io.acadus.engine.rules.RuleChecker
import io.acadus.engine.rules.RuleSentences
import io.acadus.engine.rules.RuleState
import io.acadus.engine.rules.RuleStoreException
import io.acadus.engine.rules.TextRuleService
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.WordingFlow

/**
 * Marks the rule comments (`% acadus:holds a < b`) that are broken, cannot be tested or read, or wait for the
 * person's review, and those that compare values which print the same.
 */
class LaTeXTextRuleInspection : LocalInspectionTool() {

    override fun checkFile(file: PsiFile, manager: InspectionManager, isOnTheFly: Boolean): Array<ProblemDescriptor>? {
        if (!file.name.endsWith(".tex", ignoreCase = true)) return null
        val text = file.viewProvider.contents.toString()
        if ("acadus:holds" !in text) return null
        val problems = mutableListOf<ProblemDescriptor>()
        fun report(range: TextRange, message: String, type: ProblemHighlightType, vararg fixes: LocalQuickFix) {
            problems += manager.createProblemDescriptor(file, range, message, type, isOnTheFly, *fixes)
        }
        for (rule in RuleChecker.check(text, file.project.service<TextRuleService>().context())) {
            val comment = TextRange(rule.comment.commentStart, rule.comment.end)
            when (rule.state) {
                RuleState.INVALID -> report(errorRange(rule, text.length), rule.message, ProblemHighlightType.WARNING)
                RuleState.BROKEN -> report(
                    comment, rule.message, ProblemHighlightType.WARNING,
                    SuggestWordingFix(RuleSentences.lineAt(text, rule.comment.commentStart))
                )
                RuleState.CANNOT_CHECK -> report(comment, rule.message, ProblemHighlightType.WARNING)
                RuleState.NEEDS_REVIEW -> report(
                    comment, rule.message, ProblemHighlightType.WEAK_WARNING,
                    AcceptRuleFix(RuleSentences.lineAt(text, rule.comment.commentStart), rule.canonical!!, rule.fingerprint!!)
                )
                RuleState.HOLDS -> {}
            }
            rule.warnings.forEach { report(comment, it, ProblemHighlightType.WEAK_WARNING) }
        }
        return problems.toTypedArray()
    }

    /** From the error to the end of the rule, at least one character. */
    private fun errorRange(rule: CheckedRule, length: Int): TextRange {
        val start = (rule.errorAt ?: rule.comment.commentStart).coerceIn(0, length - 1)
        return TextRange(start, maxOf(rule.comment.end, start + 1).coerceAtMost(length))
    }
}

private class AcceptRuleFix(private val line: Int, private val rule: String, private val fingerprint: String) : LocalQuickFix {

    override fun getFamilyName() = AcadusBundle.message("inspection.textRule.accept")

    override fun startInWriteAction() = false

    /** The fix writes `.acadus/rules.json` and leaves the text alone, so there is nothing to preview. */
    override fun generatePreview(project: Project, previewDescriptor: ProblemDescriptor) = IntentionPreviewInfo.EMPTY

    override fun applyFix(project: Project, descriptor: ProblemDescriptor) {
        val file = descriptor.psiElement.containingFile.originalFile.virtualFile ?: return
        val root = project.guessProjectDir() ?: return
        val path = VfsUtilCore.getRelativePath(file, root) ?: return
        object : Task.Backgroundable(project, familyName) {
            override fun run(indicator: ProgressIndicator) {
                try {
                    project.service<TextRuleService>().accept {
                        it.file == path && it.line == line && it.checked.canonical == rule && it.checked.fingerprint == fingerprint
                    }
                } catch (e: RuleStoreException) {
                    AcadusNotifications.notifyRulesNotAccepted(project, e.message.orEmpty())
                }
            }
        }.queue()
    }
}

private class SuggestWordingFix(private val line: Int) : LocalQuickFix {

    override fun getFamilyName() = AcadusBundle.message("textWording.suggest")

    override fun startInWriteAction() = false

    /** The proposal comes from a model later, so there is nothing to preview. */
    override fun generatePreview(project: Project, previewDescriptor: ProblemDescriptor) = IntentionPreviewInfo.EMPTY

    override fun applyFix(project: Project, descriptor: ProblemDescriptor) {
        val file = descriptor.psiElement.containingFile.originalFile.virtualFile ?: return
        val root = project.guessProjectDir() ?: return
        val path = VfsUtilCore.getRelativePath(file, root) ?: return
        WordingFlow.suggest(project, { it.file == path && it.line == line })
    }
}
