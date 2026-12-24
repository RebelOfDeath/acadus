package io.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.util.text.StringUtil
import io.acadus.AcadusBundle
import io.acadus.engine.rules.LocatedRule
import io.acadus.engine.rules.RuleSentences

/** Lists the rules that wait for a review, none ticked. OK accepts the ticked ones. */
class ReviewTextRulesDialog(project: Project, rules: List<LocatedRule>) : TickListDialog<LocatedRule>(
    project,
    AcadusBundle.message("action.reviewTextRules"),
    AcadusBundle.message("textRules.review.prompt"),
    AcadusBundle.message("textRules.review.accept"),
    rules,
    { rule ->
        val sentence = rule.checked.comment.sentence?.let { RuleSentences.normalize(it.text) }.orEmpty()
        listOf(rule.checked.comment.rule, "${rule.file}:${rule.line}", StringUtil.shortenTextWithEllipsis(sentence, 300, 0))
    },
    "Acadus.ReviewTextRules"
)
