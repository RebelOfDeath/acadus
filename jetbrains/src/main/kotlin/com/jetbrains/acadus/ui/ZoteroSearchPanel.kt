package com.jetbrains.acadus.ui

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import com.jetbrains.acadus.adapters.ZoteroAdapter
import com.jetbrains.acadus.model.ZoteroItem
import java.awt.BorderLayout
import java.awt.event.KeyAdapter
import java.awt.event.KeyEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.DefaultListCellRenderer
import javax.swing.DefaultListModel
import javax.swing.JButton
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JList
import javax.swing.JPanel
import javax.swing.ListSelectionModel

/** Searches the connected Zotero library and opens results back in the desktop client. */
class ZoteroSearchPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val adapter = project.service<ZoteroAdapter>()
    private val listModel = DefaultListModel<ZoteroItem>()
    private val list = JBList(listModel)
    private val searchField = JBTextField()
    private val searchButton = JButton("Search")
    private val openButton = JButton("Open in Zotero")
    private val statusLabel = JBLabel(" ")

    init {
        list.selectionMode = ListSelectionModel.SINGLE_SELECTION
        list.cellRenderer = object : DefaultListCellRenderer() {
            override fun getListCellRendererComponent(
                list: JList<*>?, value: Any?, index: Int, isSelected: Boolean, cellHasFocus: Boolean
            ): java.awt.Component {
                val label = super.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus) as JLabel
                val item = value as? ZoteroItem ?: return label
                val year = item.date.take(4)
                label.text = "${item.title} - ${item.creatorSummary} ($year)".trim()
                return label
            }
        }

        val topPanel = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(4)
            add(JBLabel("Search: "), BorderLayout.WEST)
            add(searchField, BorderLayout.CENTER)
            add(searchButton, BorderLayout.EAST)
        }
        add(topPanel, BorderLayout.NORTH)
        add(JBScrollPane(list), BorderLayout.CENTER)
        add(statusPanel(), BorderLayout.SOUTH)

        searchButton.addActionListener { runSearch() }
        searchField.addKeyListener(object : KeyAdapter() {
            override fun keyPressed(e: KeyEvent) {
                if (e.keyCode == KeyEvent.VK_ENTER) runSearch()
            }
        })
        openButton.addActionListener { openSelected() }
        openButton.isEnabled = false
        list.addListSelectionListener { openButton.isEnabled = list.selectedValue != null }
        list.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) openSelected()
            }
        })
    }

    private fun statusPanel(): JComponent = JPanel(BorderLayout()).apply {
        border = JBUI.Borders.empty(4)
        add(statusLabel, BorderLayout.WEST)
        add(openButton, BorderLayout.EAST)
    }

    private fun runSearch() {
        val query = searchField.text.trim()
        statusLabel.text = "Searching..."
        searchButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = adapter.searchItems(query)
            ApplicationManager.getApplication().invokeLater {
                searchButton.isEnabled = true
                listModel.clear()
                if (result.error != null) {
                    statusLabel.text = result.error
                } else {
                    result.items.forEach { listModel.addElement(it) }
                    statusLabel.text = "${result.items.size} result(s)."
                }
            }
        }
    }

    private fun openSelected() {
        val selected = list.selectedValue ?: return
        BrowserUtil.browse(adapter.itemLink(selected.key))
    }
}
