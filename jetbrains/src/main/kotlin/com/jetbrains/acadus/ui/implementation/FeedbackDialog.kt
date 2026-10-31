package com.jetbrains.acadus.ui.implementation

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBCheckBox
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import com.jetbrains.acadus.implementation.DraftKind
import com.jetbrains.acadus.implementation.ProposalDraft
import java.awt.Dimension
import javax.swing.BoxLayout
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * Shows the proposals drafted from an implementation's summary. Each can be edited or dropped (its
 * checkbox). Nothing is sent to the knowledge base until the person presses File.
 */
class FeedbackDialog(project: Project, private val drafts: List<ProposalDraft>) : DialogWrapper(project) {

    private class Row(val draft: ProposalDraft, val use: JBCheckBox, val label: JBTextField, val statement: JBTextArea, val rationale: JBTextArea)

    private val rows = drafts.map { d ->
        Row(
            d,
            JBCheckBox(if (d.kind == DraftKind.EDIT) "Edit of ${d.ideaId} (statement)" else "Suggest a ${d.type}", true),
            JBTextField(d.label),
            JBTextArea(d.statement, 3, 60).apply { lineWrap = true; wrapStyleWord = true },
            JBTextArea(d.rationale, 2, 60).apply { lineWrap = true; wrapStyleWord = true }
        )
    }

    init {
        title = "Feed what was learned back to the idea"
        setOKButtonText("File selected")
        init()
    }

    override fun createCenterPanel(): JComponent {
        val panel = JPanel().apply { layout = BoxLayout(this, BoxLayout.Y_AXIS); border = JBUI.Borders.empty(4) }
        panel.add(JBLabel("<html>These go to acadus-kb as proposals. A person accepts or drops each one there; nothing changes the idea until then.</html>"))
        for (r in rows) {
            panel.add(JBUIGap())
            panel.add(r.use)
            if (r.draft.kind == DraftKind.SUGGEST) {
                panel.add(JBLabel("Title"))
                panel.add(r.label)
            }
            panel.add(JBLabel(if (r.draft.kind == DraftKind.EDIT) "New statement" else "Statement"))
            panel.add(JBScrollPane(r.statement))
            panel.add(JBLabel("Why"))
            panel.add(JBScrollPane(r.rationale))
        }
        return JBScrollPane(panel).apply { preferredSize = Dimension(720, 520) }
    }

    private fun JBUIGap(): JComponent = JPanel().apply { preferredSize = Dimension(1, JBUI.scale(10)); maximumSize = preferredSize }

    /** The drafts left checked, with the text as edited. */
    fun confirmed(): List<ProposalDraft> = rows.filter { it.use.isSelected && it.statement.text.isNotBlank() }.map {
        it.draft.copy(label = it.label.text.trim(), statement = it.statement.text.trim(), rationale = it.rationale.text.trim())
    }
}
