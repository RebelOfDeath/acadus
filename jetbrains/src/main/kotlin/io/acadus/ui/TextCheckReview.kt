package io.acadus.ui

import com.intellij.notification.NotificationType
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.text.StringUtil
import io.acadus.AcadusBundle
import io.acadus.engine.rules.TextCheckException
import io.acadus.engine.rules.TextCheckService
import io.acadus.engine.rules.TextFinding

/** Lists the proposed rules, none ticked. OK writes the ticked ones and turns the others down. */
class ProposedRulesDialog(project: Project, rules: List<TextFinding>) : TickListDialog<TextFinding>(
    project,
    AcadusBundle.message("textCheck.dialog.title"),
    AcadusBundle.message("textCheck.dialog.prompt"),
    AcadusBundle.message("textCheck.dialog.ok"),
    rules,
    { finding ->
        val place = "${finding.file}:${finding.line}"
        listOf(
            finding.rule,
            if (finding.state == "broken") "does not hold: ${finding.values} ($place)" else place,
            StringUtil.shortenTextWithEllipsis(finding.sentence, 300, 0)
        )
    },
    "Acadus.ProposedTextRules"
)

/** What happens with the findings of Check Text. TypeScript: `editor/textCheckCommands.ts`. */
object TextCheckReview {

    /** Broken claims first, since the text is wrong there now; then the order of the text. */
    internal fun byUrgency(findings: List<TextFinding>): List<TextFinding> = findings.sortedBy { if (it.state == "broken") 0 else 1 }

    /**
     * Shows the proposed rules. Closing the list decides nothing. Claims that no rule can state follow as one
     * warning. Call on the EDT.
     */
    fun review(project: Project, findings: List<TextFinding>) {
        val rules = byUrgency(findings.filter { it.rule.isNotEmpty() })
        val bare = findings.filter { it.rule.isEmpty() }
        if (rules.isEmpty()) {
            doubted(project, bare)
            return
        }
        val dialog = ProposedRulesDialog(project, rules)
        if (dialog.showAndGet()) decide(project, rules, dialog.chosen, bare)
    }

    /** Writes [ticked], turns the other [rules] down, then reports the [bare] claims. */
    internal fun decide(project: Project, rules: List<TextFinding>, ticked: List<TextFinding>, bare: List<TextFinding>) {
        task(project) {
            val service = project.service<TextCheckService>()
            val outcome = service.apply(ticked)
            service.dismiss(rules.filter { it !in ticked })
            if (ticked.isNotEmpty()) {
                val count = outcome.applied.size
                val added = "Added $count text rule${if (count == 1) "" else "s"}."
                val skipped = outcome.skipped
                val reasons = skipped.map { it.second }.distinct().joinToString(" ")
                AcadusNotifications.notifyTextCheck(
                    project,
                    if (skipped.isEmpty()) added else "$added ${skipped.size} skipped. $reasons",
                    if (skipped.isEmpty()) NotificationType.INFORMATION else NotificationType.WARNING
                )
            }
            // The rules above moved the lines, so the claims are placed again.
            if (bare.isNotEmpty()) {
                val ids = bare.map { it.id }.toSet()
                doubted(project, service.pending().filter { it.id in ids })
            }
        }
    }

    private fun doubted(project: Project, claims: List<TextFinding>) {
        if (claims.isEmpty()) return
        AcadusNotifications.notifyClaimsDoubted(project, claims) {
            task(project) { project.service<TextCheckService>().dismiss(claims) }
        }
    }

    /** A background task whose [TextCheckException] becomes an error notification. */
    fun task(project: Project, block: (ProgressIndicator) -> Unit) {
        object : Task.Backgroundable(project, AcadusBundle.message("action.checkText"), true) {
            override fun run(indicator: ProgressIndicator) {
                try {
                    block(indicator)
                } catch (e: TextCheckException) {
                    AcadusNotifications.notifyTextCheckFailed(project, e.message.orEmpty())
                }
            }
        }.queue()
    }
}
