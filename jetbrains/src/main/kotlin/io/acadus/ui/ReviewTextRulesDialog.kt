package io.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.util.text.StringUtil
import com.intellij.ui.CheckBoxList
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import io.acadus.AcadusBundle
import io.acadus.engine.rules.LocatedRule
import io.acadus.engine.rules.RuleSentences
import java.awt.BorderLayout
import javax.swing.JComponent
import javax.swing.JPanel

/** Lists the rules that wait for a review, none ticked. OK accepts the ticked ones, [chosen]. */
class ReviewTextRulesDialog(project: Project, private val rules: List<LocatedRule>) : DialogWrapper(project) {

    internal val list = CheckBoxList<LocatedRule>()

    init {
        title = AcadusBundle.message("action.reviewTextRules")
        setOKButtonText(AcadusBundle.message("textRules.review.accept"))
        list.setItems(rules) { describe(it) }
        init()
    }

    val chosen: List<LocatedRule> get() = rules.filter { list.isItemSelected(it) }

    private fun describe(rule: LocatedRule): String {
        val sentence = rule.checked.comment.sentence?.let { RuleSentences.normalize(it.text) }.orEmpty()
        val lines = listOf(rule.checked.comment.rule, "${rule.file}:${rule.line}", StringUtil.shortenTextWithEllipsis(sentence, 300, 0))
        return "<html><body style='width: 420px'>${lines.joinToString("<br>") { StringUtil.escapeXmlEntities(it) }}</body></html>"
    }

    override fun createCenterPanel(): JComponent = JPanel(BorderLayout(0, JBUI.scale(8))).apply {
        add(JBLabel(AcadusBundle.message("textRules.review.prompt")), BorderLayout.NORTH)
        add(JBScrollPane(list), BorderLayout.CENTER)
        preferredSize = JBUI.size(560, 360)
    }

    override fun getPreferredFocusedComponent(): JComponent = list

    override fun getDimensionServiceKey() = "Acadus.ReviewTextRules"
}
