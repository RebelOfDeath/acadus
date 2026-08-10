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
import com.jetbrains.acadus.model.BibSyncOutcome
import com.jetbrains.acadus.model.TrackedReference
import com.jetbrains.acadus.model.ZoteroCollection
import com.jetbrains.acadus.model.ZoteroItem
import com.jetbrains.acadus.model.ZoteroLibrary
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Font
import java.awt.event.KeyAdapter
import java.awt.event.KeyEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.DefaultComboBoxModel
import javax.swing.DefaultListCellRenderer
import javax.swing.DefaultListModel
import javax.swing.JButton
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JList
import javax.swing.JPanel
import javax.swing.JSplitPane
import javax.swing.JTabbedPane
import javax.swing.JTree
import javax.swing.ListSelectionModel
import javax.swing.tree.DefaultMutableTreeNode
import javax.swing.tree.DefaultTreeCellRenderer
import javax.swing.tree.DefaultTreeModel
import javax.swing.tree.TreePath
import javax.swing.tree.TreeSelectionModel

/**
 * Searches or browses every library the connected Zotero account can see (the personal library
 * plus every group library it belongs to), adds/removes items as tracked references, and keeps
 * the project's `.bib` file in sync with them — shared by the Acadus tool window's Zotero tab and
 * [ZoteroSearchDialog], the same way [SkillRegistryPanel] backs both its tool window tab and
 * dialog.
 */
class ZoteroReferencesPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val adapter = project.service<ZoteroAdapter>()
    private val bibSync = project.service<BibSyncService>()

    private val libraryComboModel = DefaultComboBoxModel<ZoteroLibrary>().apply { addElement(ZoteroLibrary.personal()) }
    private val libraryComboBox = JComboBox(libraryComboModel)

    private val searchResultsModel = DefaultListModel<ZoteroItem>()
    private val searchResultsList = JBList(searchResultsModel)
    private val searchField = JBTextField()
    private val searchButton = JButton("Search")
    private val addButton = JButton("Add to Bibliography")
    private val openButton = JButton("Open in Zotero")
    private val searchStatusLabel = JBLabel(" ")

    private val collectionsTreeRoot = DefaultMutableTreeNode("Libraries")
    private val collectionsTreeModel = DefaultTreeModel(collectionsTreeRoot)
    private val collectionsTree = Tree(collectionsTreeModel)
    private val refreshCollectionsButton = JButton("Refresh")
    private val collectionItemsModel = DefaultListModel<ZoteroItem>()
    private val collectionItemsList = JBList(collectionItemsModel)
    private val addSelectedInCollectionButton = JButton("Add Selected")
    private val addAllInCollectionButton = JButton("Add All in Collection")
    private val browseStatusLabel = JBLabel(" ")
    private var currentCollection: ZoteroCollection? = null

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
        collectionsTree.selectionModel.selectionMode = TreeSelectionModel.SINGLE_TREE_SELECTION
        collectionsTree.cellRenderer = libraryTreeRenderer()

        trackedList.selectionMode = ListSelectionModel.SINGLE_SELECTION
        trackedList.cellRenderer = object : DefaultListCellRenderer() {
            override fun getListCellRendererComponent(
                list: JList<*>?, value: Any?, index: Int, isSelected: Boolean, cellHasFocus: Boolean
            ): Component {
                val label = super.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus) as JLabel
                val reference = value as? TrackedReference ?: return label
                label.text = "${reference.citeKey} (${reference.libraryName})"
                return label
            }
        }

        val topTabs = JTabbedPane().apply {
            addTab("Search", searchPanel())
            addTab("Browse", browsePanel())
        }
        add(JSplitPane(JSplitPane.VERTICAL_SPLIT, topTabs, trackedPanel()).apply {
            resizeWeight = 0.55
        }, BorderLayout.CENTER)

        searchButton.addActionListener { runSearch() }
        searchField.addKeyListener(object : KeyAdapter() {
            override fun keyPressed(e: KeyEvent) {
                if (e.keyCode == KeyEvent.VK_ENTER) runSearch()
            }
        })
        libraryComboBox.addActionListener {
            searchResultsModel.clear()
            searchStatusLabel.text = " "
        }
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
                currentCollection = null
                collectionItemsModel.clear()
                addAllInCollectionButton.isEnabled = false
                browseStatusLabel.text = " "
            }
        }
        refreshCollectionsButton.addActionListener { reloadLibraries() }
        addSelectedInCollectionButton.addActionListener { addSelectedInCollectionToBibliography() }
        addAllInCollectionButton.addActionListener { addAllInCollectionToBibliography() }
        addSelectedInCollectionButton.isEnabled = false
        addAllInCollectionButton.isEnabled = false
        collectionItemsList.addListSelectionListener {
            addSelectedInCollectionButton.isEnabled = collectionItemsList.selectedValue != null
        }
        collectionItemsList.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) {
                    val selected = collectionItemsList.selectedValue ?: return
                    BrowserUtil.browse(adapter.itemLink(selected.library, selected.key))
                }
            }
        })

        removeButton.addActionListener { removeSelectedReference() }
        removeButton.isEnabled = false
        trackedList.addListSelectionListener { removeButton.isEnabled = trackedList.selectedValue != null }
        resolveConflictsButton.addActionListener { resolveConflicts() }

        reloadLibraries()
        reloadTrackedReferences()
    }

    /** Wraps title/creator text so long entries are readable instead of clipped behind a horizontal scrollbar. */
    private fun zoteroItemRenderer(): DefaultListCellRenderer = object : DefaultListCellRenderer() {
        override fun getListCellRendererComponent(
            list: JList<*>?, value: Any?, index: Int, isSelected: Boolean, cellHasFocus: Boolean
        ): Component {
            val label = super.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus) as JLabel
            val item = value as? ZoteroItem ?: return label
            val subtitle = listOfNotNull(item.creatorSummary.ifBlank { null }, item.date.take(4).ifBlank { null })
                .joinToString(", ")
            label.text = "<html><body style='width: 300px'><b>${item.title.escapeHtml()}</b>" +
                (if (subtitle.isNotBlank()) "<br><span style='color:gray'>${subtitle.escapeHtml()}</span>" else "") +
                "</body></html>"
            label.toolTipText = if (subtitle.isNotBlank()) "${item.title} ($subtitle)" else item.title
            return label
        }
    }

    /** Bolds library-root nodes so they read as section headers over their nested collections. */
    private fun libraryTreeRenderer(): DefaultTreeCellRenderer = object : DefaultTreeCellRenderer() {
        override fun getTreeCellRendererComponent(
            tree: JTree?, value: Any?, sel: Boolean, expanded: Boolean, leaf: Boolean, row: Int, hasFocus: Boolean
        ): Component {
            val component = super.getTreeCellRendererComponent(tree, value, sel, expanded, leaf, row, hasFocus)
            val isLibraryRoot = (value as? DefaultMutableTreeNode)?.userObject is ZoteroLibrary
            font = font.deriveFont(if (isLibraryRoot) Font.BOLD else Font.PLAIN)
            return component
        }
    }

    private fun String.escapeHtml(): String = replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    private fun searchPanel(): JComponent = JPanel(BorderLayout()).apply {
        val topPanel = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(4)
            add(JBLabel("Search: "), BorderLayout.WEST)
            add(searchField, BorderLayout.CENTER)
            add(JPanel().apply { add(libraryComboBox); add(searchButton) }, BorderLayout.EAST)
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
        val library = libraryComboModel.selectedItem as? ZoteroLibrary ?: ZoteroLibrary.personal()
        val query = searchField.text.trim()
        searchStatusLabel.text = "Searching ${library.name}..."
        searchButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = adapter.searchItems(library, query)
            ApplicationManager.getApplication().invokeLater {
                searchButton.isEnabled = true
                searchResultsModel.clear()
                if (result.error != null) {
                    searchStatusLabel.text = result.error
                } else {
                    result.items.forEach { searchResultsModel.addElement(it) }
                    searchStatusLabel.text = "${result.items.size} result(s) in ${library.name}."
                }
            }
        }
    }

    private fun openSelectedInZotero() {
        val selected = searchResultsList.selectedValue ?: return
        BrowserUtil.browse(adapter.itemLink(selected.library, selected.key))
    }

    private fun addSelectedToBibliography() {
        val selected = searchResultsList.selectedValue ?: return
        addButton.isEnabled = false
        searchStatusLabel.text = "Adding to bibliography..."
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcome = bibSync.addReference(selected)
            val message = withBibliographyWarning(outcome)
            ApplicationManager.getApplication().invokeLater {
                addButton.isEnabled = true
                searchStatusLabel.text = message
                if (outcome.success) reloadTrackedReferences()
            }
        }
    }

    /** Appends a warning to a successful outcome's message when the manuscript never wires the .bib file in. Call off the EDT. */
    private fun withBibliographyWarning(outcome: BibSyncOutcome): String {
        if (!outcome.success || bibSync.isBibliographyDeclared()) return outcome.message
        return "${outcome.message} Warning: no \\bibliography{} or \\addbibresource{} found for it in your manuscript " +
            "yet, so LaTeX won't render it until you add one."
    }

    /**
     * Fetches every library the account can see (personal + every group), then that library's
     * whole collection tree, and rebuilds both the Search library picker and the Browse tree —
     * both draw from the same fetch so switching tabs never shows stale or mismatched libraries.
     */
    private fun reloadLibraries() {
        refreshCollectionsButton.isEnabled = false
        browseStatusLabel.text = "Loading libraries..."
        ApplicationManager.getApplication().executeOnPooledThread {
            val libraries = adapter.fetchLibraries()
            val libraryNodes = libraries.map { library ->
                val libraryNode = DefaultMutableTreeNode(library)
                val collections = adapter.fetchCollections(library)
                val nodesByKey = collections.associateWith { DefaultMutableTreeNode(it) }.mapKeys { (c, _) -> c.key }
                collections.forEach { collection ->
                    val node = nodesByKey.getValue(collection.key)
                    val parentNode = collection.parentKey?.let { nodesByKey[it] } ?: libraryNode
                    parentNode.add(node)
                }
                libraryNode
            }

            ApplicationManager.getApplication().invokeLater {
                refreshCollectionsButton.isEnabled = true

                val previouslySelected = libraryComboModel.selectedItem as? ZoteroLibrary
                libraryComboModel.removeAllElements()
                libraries.forEach { libraryComboModel.addElement(it) }
                libraryComboModel.selectedItem = libraries.firstOrNull { it.id == previouslySelected?.id && it.isGroup == previouslySelected.isGroup }
                    ?: libraries.firstOrNull()

                collectionsTreeRoot.removeAllChildren()
                libraryNodes.forEach { collectionsTreeRoot.add(it) }
                collectionsTreeModel.reload()
                for (i in 0 until collectionsTreeRoot.childCount) {
                    collectionsTree.expandPath(TreePath(arrayOf(collectionsTreeRoot, collectionsTreeRoot.getChildAt(i))))
                }
                browseStatusLabel.text = if (libraries.size > 1) {
                    "${libraries.size} libraries (My Library + ${libraries.size - 1} group(s))."
                } else {
                    "My Library only. No group libraries found; add one manually in Settings if you expect one here."
                }
            }
        }
    }

    private fun loadCollectionItems(collection: ZoteroCollection) {
        currentCollection = collection
        browseStatusLabel.text = "Loading ${collection.name}..."
        addAllInCollectionButton.isEnabled = false
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = adapter.fetchCollectionItems(collection.library, collection.key)
            ApplicationManager.getApplication().invokeLater {
                collectionItemsModel.clear()
                if (result.error != null && result.items.isEmpty()) {
                    browseStatusLabel.text = result.error
                } else {
                    result.items.forEach { collectionItemsModel.addElement(it) }
                    addAllInCollectionButton.isEnabled = result.items.isNotEmpty()
                    browseStatusLabel.text = "${result.items.size} item(s) in ${collection.name} (${collection.library.name})." +
                        if (result.truncated) " List truncated." else ""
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
            val message = withBibliographyWarning(outcome)
            ApplicationManager.getApplication().invokeLater {
                addSelectedInCollectionButton.isEnabled = true
                browseStatusLabel.text = message
                if (outcome.success) reloadTrackedReferences()
            }
        }
    }

    private fun addAllInCollectionToBibliography() {
        val collection = currentCollection ?: return
        val items = (0 until collectionItemsModel.size()).map { collectionItemsModel.getElementAt(it) }
        if (items.isEmpty()) return
        val confirmed = Messages.showYesNoDialog(
            project,
            "Add all ${items.size} reference(s) from '${collection.name}' (${collection.library.name}) to the bibliography?",
            "Acadus: Zotero References",
            Messages.getQuestionIcon()
        ) == Messages.YES
        if (!confirmed) return

        addAllInCollectionButton.isEnabled = false
        browseStatusLabel.text = "Adding ${items.size} reference(s)..."
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcomes = bibSync.addReferences(items)
            val bibliographyDeclared = bibSync.isBibliographyDeclared()
            ApplicationManager.getApplication().invokeLater {
                addAllInCollectionButton.isEnabled = true
                val addedCount = outcomes.count { it.success }
                val failedOutcomes = outcomes.filterNot { it.success }
                val summary = if (failedOutcomes.isEmpty()) "$addedCount reference(s) added." else "$addedCount added, ${failedOutcomes.size} failed."
                browseStatusLabel.text = if (addedCount > 0 && !bibliographyDeclared) {
                    "$summary Warning: no \\bibliography{} or \\addbibresource{} found in your manuscript yet."
                } else {
                    summary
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
