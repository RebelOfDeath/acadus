package com.jetbrains.acadus.ui

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import com.jetbrains.acadus.engine.AcadusSkill
import com.jetbrains.acadus.engine.SkillRegistryService
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.Font
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/**
 * Browses the Acadus Skill Registry (bundled, curated Claude Code skills) and installs/removes
 * them into this project's `.claude/skills/`. Shared verbatim by the tool window's "Skills" tab,
 * the Settings > Tools > Acadus > Skill Registry page, and the "Open Skill Registry..." action's
 * dialog, so all three surfaces reflect the same install state without separate bookkeeping.
 */
class SkillRegistryPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val service = project.service<SkillRegistryService>()
    private val listModel = DefaultListModel<AcadusSkill>()
    private val list = JList(listModel)
    private val searchField = JTextField()
    private val detailArea = JEditorPane("text/html", "").apply { isEditable = false; isOpaque = false }
    private val installButton = JButton()
    private val sourceButton = JButton("View Source")

    init {
        list.cellRenderer = SkillCellRenderer(service)
        list.selectionMode = ListSelectionModel.SINGLE_SELECTION

        searchField.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent?) = reload()
            override fun removeUpdate(e: DocumentEvent?) = reload()
            override fun changedUpdate(e: DocumentEvent?) = reload()
        })

        val searchPanel = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(4)
            add(JBLabel("Search: "), BorderLayout.WEST)
            add(searchField, BorderLayout.CENTER)
        }
        add(searchPanel, BorderLayout.NORTH)
        add(JBScrollPane(list), BorderLayout.CENTER)

        val actionsPanel = JPanel().apply {
            add(installButton)
            add(sourceButton)
        }
        val detailPanel = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(8)
            preferredSize = Dimension(320, 0)
            add(JBScrollPane(detailArea), BorderLayout.CENTER)
            add(actionsPanel, BorderLayout.SOUTH)
        }
        add(detailPanel, BorderLayout.EAST)

        installButton.addActionListener { toggleInstall() }
        sourceButton.addActionListener { selectedSkill()?.sourceUrl?.let { BrowserUtil.browse(it) } }
        list.addListSelectionListener { updateDetail() }

        reload()
    }

    private fun selectedSkill(): AcadusSkill? = list.selectedValue

    /** Re-reads install status from disk and re-applies the current search filter. Safe to call after external changes. */
    fun reload() {
        val query = searchField.text.trim().lowercase()
        val previouslySelected = selectedSkill()
        listModel.clear()
        service.listSkills()
            .filter {
                query.isEmpty() ||
                    it.skill.displayName.lowercase().contains(query) ||
                    it.skill.summary.lowercase().contains(query)
            }
            .forEach { listModel.addElement(it.skill) }

        when {
            previouslySelected != null && listModel.contains(previouslySelected) -> list.setSelectedValue(previouslySelected, true)
            !listModel.isEmpty -> list.selectedIndex = 0
        }
        updateDetail()
    }

    private fun updateDetail() {
        val skill = selectedSkill()
        if (skill == null) {
            detailArea.text = ""
            installButton.isEnabled = false
            sourceButton.isEnabled = false
            return
        }
        val installed = service.isInstalled(skill)
        val attribution = if (skill.sourceUrl != null) {
            "Adapted with attribution from <a href=\"${skill.sourceUrl}\">${skill.sourceName}</a>, " +
                "licensed under ${skill.license}."
        } else {
            "Authored by the Acadus team."
        }
        val status = if (installed) {
            "Installed at <code>.claude/skills/${skill.id}/SKILL.md</code>."
        } else {
            "Not installed in this project yet."
        }
        detailArea.text = """
            <html><body style='width: 260px; font-family: sans-serif'>
            <h3>${skill.displayName}</h3>
            <p>${skill.summary}</p>
            <p><i>$attribution</i></p>
            <p>$status</p>
            </body></html>
        """.trimIndent()
        installButton.isEnabled = true
        installButton.text = if (installed) "Remove from Project" else "Add to Project"
        sourceButton.isEnabled = skill.sourceUrl != null
    }

    private fun toggleInstall() {
        val skill = selectedSkill() ?: return
        if (service.isInstalled(skill)) service.uninstall(skill) else service.install(skill)
        reload()
    }

    private class SkillCellRenderer(private val service: SkillRegistryService) : ListCellRenderer<AcadusSkill> {
        private val label = JLabel()

        override fun getListCellRendererComponent(
            list: JList<out AcadusSkill>,
            value: AcadusSkill,
            index: Int,
            isSelected: Boolean,
            cellHasFocus: Boolean
        ): java.awt.Component {
            val installed = service.isInstalled(value)
            label.text = if (installed) "${value.displayName}  ✓ installed" else value.displayName
            label.font = label.font.deriveFont(if (installed) Font.BOLD else Font.PLAIN)
            label.isOpaque = true
            label.background = if (isSelected) list.selectionBackground else list.background
            label.foreground = if (isSelected) list.selectionForeground else list.foreground
            label.border = JBUI.Borders.empty(4)
            return label
        }
    }
}
