package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import java.awt.Dimension
import javax.swing.JComponent

class ZoteroSearchDialog(project: Project) : DialogWrapper(project, true) {

    private val searchPanel = ZoteroSearchPanel(project)

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_ZOTERO

    init {
        title = "Search Zotero Library"
        setOKButtonText("Close")
        isModal = false
        init()
    }

    override fun createCenterPanel(): JComponent = searchPanel.apply { preferredSize = Dimension(560, 380) }

    override fun createActions() = arrayOf(okAction)
}
