package io.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.util.text.StringUtil
import com.intellij.ui.CheckBoxList
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import javax.swing.JComponent
import javax.swing.JPanel

/** A list with checkboxes, none ticked. OK takes the ticked ones, [chosen]. Each item shows its [lines]. */
open class TickListDialog<T : Any>(
    project: Project,
    title: String,
    private val prompt: String,
    okText: String,
    private val items: List<T>,
    private val lines: (T) -> List<String>,
    private val dimensionKey: String
) : DialogWrapper(project) {

    internal val list = CheckBoxList<T>()

    init {
        this.title = title
        setOKButtonText(okText)
        list.setItems(items) { describe(it) }
        init()
    }

    val chosen: List<T> get() = items.filter { list.isItemSelected(it) }

    private fun describe(item: T): String =
        "<html><body style='width: 420px'>${lines(item).joinToString("<br>") { StringUtil.escapeXmlEntities(it) }}</body></html>"

    override fun createCenterPanel(): JComponent = JPanel(BorderLayout(0, JBUI.scale(8))).apply {
        add(JBLabel("<html><body style='width: 500px'>${StringUtil.escapeXmlEntities(prompt)}</body></html>"), BorderLayout.NORTH)
        add(JBScrollPane(list), BorderLayout.CENTER)
        preferredSize = JBUI.size(560, 360)
    }

    override fun getPreferredFocusedComponent(): JComponent = list

    override fun getDimensionServiceKey() = dimensionKey
}
