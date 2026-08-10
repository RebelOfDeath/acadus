package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import java.awt.Dimension
import javax.swing.JComponent

/** Quick-access entry point for Zotero reference management from the Acadus action menu / Tools menu. */
class ZoteroSearchDialog(project: Project) : DialogWrapper(project, true) {

    private val referencesPanel = ZoteroReferencesPanel(project)

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_ZOTERO

    init {
        title = "Zotero Library"
        setOKButtonText("Close")
        isModal = false
        init()
    }

    override fun createCenterPanel(): JComponent = referencesPanel.apply { preferredSize = Dimension(640, 560) }

    override fun createActions() = arrayOf(okAction)
}
