package com.jetbrains.acadus.ui

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.ui.treeStructure.Tree
import com.intellij.util.ui.JBUI
import com.jetbrains.acadus.adapters.BibSyncService
import com.jetbrains.acadus.adapters.ZoteroAdapter
import com.jetbrains.acadus.model.BibConflictKind
import com.jetbrains.acadus.model.TrackedReference
import com.jetbrains.acadus.model.ZoteroCollection
import com.jetbrains.acadus.model.ZoteroItem
import java.awt.BorderLayout
import java.awt.Component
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
import javax.swing.JSplitPane
import javax.swing.JTabbedPane
import javax.swing.ListSelectionModel
import javax.swing.tree.DefaultMutableTreeNode
import javax.swing.tree.DefaultTreeModel

/**
 * Searches or browses the connected Zotero library, adds/removes items as tracked references, and
 * keeps the project's `.bib` file in sync with them — shared by the Acadus tool window's Zotero
 * tab and [ZoteroSearchDialog], the same way [SkillRegistryPanel] backs both its tool window tab
 * and dialog.
 */
class ZoteroReferencesPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val adapter = project.service<ZoteroAdapter>()
    private val bibSync = project.service<BibSyncService>()

    private val searchResultsModel = DefaultListModel<ZoteroItem>()
    private val searchResultsList = JBList(searchResultsModel)
    private val searchField = JBTextField()
    private val searchButton = JButton("Search")
    private val addButton = JButton("Add to Bibliography")
    private val openButton = JButton("Open in Zotero")
    private val searchStatusLabel = JBLabel(" ")

    private val collectionsTreeRoot = DefaultMutableTreeNode("Library")
    private val collectionsTreeModel = DefaultTreeModel(collectionsTreeRoot)
    private val collectionsTree = Tree(collectionsTreeModel)
    private val refreshCollectionsButton = JButton("Refresh")
    private val collectionItemsModel = DefaultListModel<ZoteroItem>()
    private val collectionItemsList = JBList(collectionItemsModel)
    private val addSelectedInCollectionButton = JButton("Add Selected")
    private val addAllInCollectionButton = JButton("Add All in Collection")
    private val browseStatusLabel = JBLabel(" ")
    private var currentCollectionName = ""

    private val trackedModel = DefaultListModel<TrackedReference>()
    private val trackedList = JBList(trackedModel)
    private val removeButton = JButton("Remove")
    private val resolveConflictsButton = JButton("Resolve Conflicts…")
    private val trackedStatusLabel = JBLabel(" ")

    init {
        searchResultsList.selectionMode = ListSelectionModel.SINGLE_SELECTION
        searchResultsList.cellRenderer = zoteroItemRenderer()
        collectionItemsList.selectionMode = ListSelectionModel.SINGLE_SELECTION
        collectionItemsList.cellRenderer = zoteroItemRenderer()
        collectionsTree.isRootVisible = false
        collectionsTree.showsRootHandles = true
        collectionsTree.selectionModel.selectionMode = javax.swing.tree.TreeSelectionModel.SINGLE_TREE_SELECTION

        trackedList.selectionMode = ListSelectionModel.SINGLE_SELECTION
        trackedList.cellRenderer = object : DefaultListCellRenderer() {
            override fun getListCellRendererComponent(
                list: JList<*>?, value: Any?, index: Int, isSelected: Boolean, cellHasFocus: Boolean
            ): Component {
                val label = super.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus) as JLabel
                val reference = value as? TrackedReference ?: return label
                label.text = "${reference.citeKey} (${reference.zoteroKey})"
                return label
            }
        }

        val topTabs = JTabbedPane().apply {
            addTab("Search", searchPanel())
            addTab("Browse", browsePanel())
        }
        add(JSplitPane(JSplitPane.VERTICAL_SPLIT, topTabs, trackedPanel()).apply {
            resizeWeight = 0.5
        }, BorderLayout.CENTER)

        searchButton.addActionListener { runSearch() }
        searchField.addKeyListener(object : KeyAdapter() {
            override fun keyPressed(e: KeyEvent) {
                if (e.keyCode == KeyEvent.VK_ENTER) runSearch()
            }
        })
        openButton.addActionListener { openSelectedInZotero() }
        addButton.addActionListener { addSelectedToBibliography() }
        addButton.isEnabled = false
        openButton.isEnabled = false
        searchResultsList.addListSelectionListener {
            val hasSelection = searchResultsList.selectedValue != null
            addButton.isEnabled = hasSelection
            openButton.isEnabled = hasSelection
        }
        searchResultsList.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) openSelectedInZotero()
            }
        })

        collectionsTree.addTreeSelectionListener {
            val node = collectionsTree.lastSelectedPathComponent as? DefaultMutableTreeNode
            val collection = node?.userObject as? ZoteroCollection
            if (collection != null) loadCollectionItems(collection) else {
                collectionItemsModel.clear()
                addAllInCollectionButton.isEnabled = false
                browseStatusLabel.text = " "
            }
        }
        refreshCollectionsButton.addActionListener { reloadCollections() }
        addSelectedInCollectionButton.addActionListener { addSelectedInCollectionToBibliography() }
        addAllInCollectionButton.addActionListener { addAllInCollectionToBibliography() }
        addSelectedInCollectionButton.isEnabled = false
        addAllInCollectionButton.isEnabled = false
        collectionItemsList.addListSelectionListener {
            addSelectedInCollectionButton.isEnabled = collectionItemsList.selectedValue != null
        }
        collectionItemsList.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) BrowserUtil.browse(adapter.itemLink(collectionItemsList.selectedValue?.key ?: return))
            }
        })

        removeButton.addActionListener { removeSelectedReference() }
        removeButton.isEnabled = false
        trackedList.addListSelectionListener { removeButton.isEnabled = trackedList.selectedValue != null }
        resolveConflictsButton.addActionListener { resolveConflicts() }

        reloadCollections()
        reloadTrackedReferences()
    }

    private fun zoteroItemRenderer(): DefaultListCellRenderer = object : DefaultListCellRenderer() {
        override fun getListCellRendererComponent(
            list: JList<*>?, value: Any?, index: Int, isSelected: Boolean, cellHasFocus: Boolean
        ): Component {
            val label = super.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus) as JLabel
            val item = value as? ZoteroItem ?: return label
            label.text = "${item.title} - ${item.creatorSummary} (${item.date.take(4)})".trim()
            return label
        }
    }

    private fun searchPanel(): JComponent = JPanel(BorderLayout()).apply {
        val topPanel = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(4)
            add(JBLabel("Search: "), BorderLayout.WEST)
            add(searchField, BorderLayout.CENTER)
            add(searchButton, BorderLayout.EAST)
        }
        add(topPanel, BorderLayout.NORTH)
        add(JBScrollPane(searchResultsList), BorderLayout.CENTER)
        add(JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(4)
            add(searchStatusLabel, BorderLayout.WEST)
            add(JPanel().apply { add(addButton); add(openButton) }, BorderLayout.EAST)
        }, BorderLayout.SOUTH)
    }

    private fun browsePanel(): JComponent = JPanel(BorderLayout()).apply {
        val treePanel = JPanel(BorderLayout()).apply {
            add(JBScrollPane(collectionsTree), BorderLayout.CENTER)
            add(JPanel(BorderLayout()).apply {
                border = JBUI.Borders.empty(4)
                add(refreshCollectionsButton, BorderLayout.EAST)
            }, BorderLayout.SOUTH)
        }
        val itemsPanel = JPanel(BorderLayout()).apply {
            add(JBScrollPane(collectionItemsList), BorderLayout.CENTER)
            add(JPanel(BorderLayout()).apply {
                border = JBUI.Borders.empty(4)
                add(browseStatusLabel, BorderLayout.WEST)
                add(JPanel().apply { add(addSelectedInCollectionButton); add(addAllInCollectionButton) }, BorderLayout.EAST)
            }, BorderLayout.SOUTH)
        }
        add(JSplitPane(JSplitPane.HORIZONTAL_SPLIT, treePanel, itemsPanel).apply { dividerLocation = 220 }, BorderLayout.CENTER)
    }

    private fun trackedPanel(): JComponent = JPanel(BorderLayout()).apply {
        add(JBLabel("Tracked references (synced to .bib):").apply { border = JBUI.Borders.empty(4) }, BorderLayout.NORTH)
        add(JBScrollPane(trackedList), BorderLayout.CENTER)
        add(JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(4)
            add(trackedStatusLabel, BorderLayout.WEST)
            add(JPanel().apply { add(removeButton); add(resolveConflictsButton) }, BorderLayout.EAST)
        }, BorderLayout.SOUTH)
    }

    private fun runSearch() {
        val query = searchField.text.trim()
        searchStatusLabel.text = "Searching..."
        searchButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = adapter.searchItems(query)
            ApplicationManager.getApplication().invokeLater {
                searchButton.isEnabled = true
                searchResultsModel.clear()
                if (result.error != null) {
                    searchStatusLabel.text = result.error
                } else {
                    result.items.forEach { searchResultsModel.addElement(it) }
                    searchStatusLabel.text = "${result.items.size} result(s)."
                }
            }
        }
    }

    private fun openSelectedInZotero() {
        val selected = searchResultsList.selectedValue ?: return
        BrowserUtil.browse(adapter.itemLink(selected.key))
    }

    private fun addSelectedToBibliography() {
        val selected = searchResultsList.selectedValue ?: return
        addButton.isEnabled = false
        searchStatusLabel.text = "Adding to bibliography..."
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcome = bibSync.addReference(selected)
            ApplicationManager.getApplication().invokeLater {
                addButton.isEnabled = true
                searchStatusLabel.text = outcome.message
                if (outcome.success) reloadTrackedReferences()
            }
        }
    }

    /** Fetches the whole collection tree in the background and rebuilds the tree model on the EDT. */
    private fun reloadCollections() {
        refreshCollectionsButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val collections = adapter.fetchCollections()
            ApplicationManager.getApplication().invokeLater {
                refreshCollectionsButton.isEnabled = true
                collectionsTreeRoot.removeAllChildren()
                val nodesByKey = collections.associateWith { DefaultMutableTreeNode(it) }
                    .mapKeys { (collection, _) -> collection.key }
                collections.forEach { collection ->
                    val node = nodesByKey.getValue(collection.key)
                    val parentNode = collection.parentKey?.let { nodesByKey[it] } ?: collectionsTreeRoot
                    parentNode.add(node)
                }
                collectionsTreeModel.reload()
            }
        }
    }

    private fun loadCollectionItems(collection: ZoteroCollection) {
        currentCollectionName = collection.name
        browseStatusLabel.text = "Loading..."
        addAllInCollectionButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = adapter.fetchCollectionItems(collection.key)
            ApplicationManager.getApplication().invokeLater {
                collectionItemsModel.clear()
                if (result.error != null && result.items.isEmpty()) {
                    browseStatusLabel.text = result.error
                } else {
                    result.items.forEach { collectionItemsModel.addElement(it) }
                    addAllInCollectionButton.isEnabled = result.items.isNotEmpty()
                    browseStatusLabel.text = "${result.items.size} item(s)." + if (result.truncated) " (list truncated)" else ""
                }
            }
        }
    }

    private fun addSelectedInCollectionToBibliography() {
        val selected = collectionItemsList.selectedValue ?: return
        addSelectedInCollectionButton.isEnabled = false
        browseStatusLabel.text = "Adding to bibliography..."
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcome = bibSync.addReference(selected)
            ApplicationManager.getApplication().invokeLater {
                addSelectedInCollectionButton.isEnabled = true
                browseStatusLabel.text = outcome.message
                if (outcome.success) reloadTrackedReferences()
            }
        }
    }

    private fun addAllInCollectionToBibliography() {
        val items = (0 until collectionItemsModel.size()).map { collectionItemsModel.getElementAt(it) }
        if (items.isEmpty()) return
        val confirmed = Messages.showYesNoDialog(
            project,
            "Add all ${items.size} reference(s) from '$currentCollectionName' to the bibliography?",
            "Acadus: Zotero References",
            Messages.getQuestionIcon()
        ) == Messages.YES
        if (!confirmed) return

        addAllInCollectionButton.isEnabled = false
        browseStatusLabel.text = "Adding ${items.size} reference(s)..."
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcomes = bibSync.addReferences(items)
            ApplicationManager.getApplication().invokeLater {
                addAllInCollectionButton.isEnabled = true
                val addedCount = outcomes.count { it.success }
                val failedOutcomes = outcomes.filterNot { it.success }
                browseStatusLabel.text = if (failedOutcomes.isEmpty()) {
                    "$addedCount reference(s) added."
                } else {
                    "$addedCount added, ${failedOutcomes.size} failed."
                }
                if (failedOutcomes.isNotEmpty()) {
                    Messages.showWarningDialog(project, failedOutcomes.joinToString("\n") { it.message }, "Acadus: Zotero References")
                }
                reloadTrackedReferences()
            }
        }
    }

    private fun removeSelectedReference() {
        val selected = trackedList.selectedValue ?: return
        removeButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcome = bibSync.removeReference(selected.citeKey)
            ApplicationManager.getApplication().invokeLater {
                removeButton.isEnabled = true
                if (outcome.needsConflictResolution) {
                    Messages.showWarningDialog(project, outcome.message, "Acadus: Zotero References")
                } else {
                    trackedStatusLabel.text = outcome.message
                    if (outcome.success) reloadTrackedReferences()
                }
            }
        }
    }

    private fun resolveConflicts() {
        resolveConflictsButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val conflicts = bibSync.detectConflicts()
            ApplicationManager.getApplication().invokeLater {
                resolveConflictsButton.isEnabled = true
                if (conflicts.isEmpty()) {
                    Messages.showInfoMessage(project, "No conflicts found between .bib and Acadus's tracked references.", "Acadus: Zotero References")
                    return@invokeLater
                }
                val candidates = conflicts.map {
                    val label = if (it.kind == BibConflictKind.DELETED_EXTERNALLY) "${it.citeKey} (deleted)" else "${it.citeKey} (modified)"
                    DiffCandidate(label, it.currentText, it.trackedText)
                }
                val dialog = PartialAcceptDiffDialog(project, candidates)
                if (!dialog.showAndGet()) return@invokeLater

                val resolutions = dialog.results().mapKeys { (label, _) -> label.substringBefore(" (") }
                ApplicationManager.getApplication().executeOnPooledThread {
                    bibSync.applyConflictResolutions(resolutions)
                    ApplicationManager.getApplication().invokeLater {
                        trackedStatusLabel.text = "${resolutions.size} conflict(s) resolved."
                        reloadTrackedReferences()
                    }
                }
            }
        }
    }

    /** Reloads the tracked-reference list and refreshes the conflict count, off the EDT. */
    fun reloadTrackedReferences() {
        ApplicationManager.getApplication().executeOnPooledThread {
            val tracked = bibSync.trackedReferences()
            val conflictCount = bibSync.detectConflicts().size
            ApplicationManager.getApplication().invokeLater {
                trackedModel.clear()
                tracked.forEach { trackedModel.addElement(it) }
                resolveConflictsButton.isEnabled = conflictCount > 0
                trackedStatusLabel.text = if (conflictCount > 0) {
                    "$conflictCount conflict(s) need review."
                } else {
                    "${tracked.size} reference(s) tracked."
                }
            }
        }
    }
}
