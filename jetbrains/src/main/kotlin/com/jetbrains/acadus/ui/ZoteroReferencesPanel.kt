package com.jetbrains.acadus.ui

import com.intellij.icons.AllIcons
import com.intellij.ide.BrowserUtil
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.actionSystem.ex.ActionUtil
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.JBPopupMenu
import com.intellij.openapi.ui.Messages
import com.intellij.ui.ColoredListCellRenderer
import com.intellij.ui.ColoredTreeCellRenderer
import com.intellij.ui.OnePixelSplitter
import com.intellij.ui.SearchTextField
import com.intellij.ui.SimpleColoredComponent
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.treeStructure.Tree
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import com.jetbrains.acadus.adapters.BibSyncService
import com.jetbrains.acadus.adapters.ZoteroAdapter
import com.jetbrains.acadus.model.BibConflict
import com.jetbrains.acadus.model.BibConflictKind
import com.jetbrains.acadus.model.BibSyncOutcome
import com.jetbrains.acadus.model.TrackedReference
import com.jetbrains.acadus.model.ZoteroCollection
import com.jetbrains.acadus.model.ZoteroItem
import com.jetbrains.acadus.model.ZoteroLibrary
import com.jetbrains.acadus.settings.AcadusConfigurable
import com.jetbrains.acadus.settings.AcadusWebHelpProvider
import java.awt.BorderLayout
import java.awt.Component
import java.awt.event.KeyAdapter
import java.awt.event.KeyEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.DefaultComboBoxModel
import javax.swing.DefaultListModel
import javax.swing.Icon
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JList
import javax.swing.JPanel
import javax.swing.JTree
import javax.swing.ListCellRenderer
import javax.swing.ListSelectionModel
import javax.swing.tree.DefaultMutableTreeNode
import javax.swing.tree.DefaultTreeModel
import javax.swing.tree.TreePath
import javax.swing.tree.TreeSelectionModel

/**
 * Every library the local Zotero client can see (the personal library and each group library),
 * browsed by collection or searched, and the references Acadus keeps in the project's `.bib` file.
 * Backs both the tool window's Zotero tab and [ZoteroSearchDialog].
 *
 * One view: the collection tree on the left, the items of the selected collection (or the results
 * of a search) on the right, and the `.bib` file's tracked references below. Items already in the
 * `.bib` file carry a check, and an empty list always says why it is empty.
 */
class ZoteroReferencesPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val adapter = project.service<ZoteroAdapter>()
    private val bibSync = project.service<BibSyncService>()

    private val libraryModel = DefaultComboBoxModel<ZoteroLibrary>().apply { addElement(ZoteroLibrary.personal()) }
    private val libraryBox = JComboBox(libraryModel)
    private val searchField = SearchTextField(false).apply { textEditor.emptyText.text = "Search title, author, year" }

    private val treeRoot = DefaultMutableTreeNode()
    private val treeModel = DefaultTreeModel(treeRoot)
    private val tree = Tree(treeModel)

    private val itemsModel = DefaultListModel<ZoteroItem>()
    private val itemsList = JBList(itemsModel)
    private val itemsHeader = JBLabel()

    private val trackedModel = DefaultListModel<TrackedReference>()
    private val trackedList = JBList(trackedModel)
    private val trackedHeader = JBLabel()
    private var conflicts: Map<String, BibConflict> = emptyMap()
    private var trackedKeys: Set<String> = emptySet()

    private val status = JBLabel(" ").apply {
        foreground = UIUtil.getContextHelpForeground()
        border = JBUI.Borders.empty(4, 8)
    }

    /** What the item list shows: a collection's items or a search's results. */
    private var currentCollection: ZoteroCollection? = null
    private var currentQuery: String? = null
    private var reachable = true

    // --- Layout ------------------------------------------------------------------------------

    private fun topBar(): JComponent = JPanel(BorderLayout(JBUI.scale(6), 0)).apply {
        border = JBUI.Borders.empty(4, 6)
        add(libraryBox, BorderLayout.WEST)
        add(searchField, BorderLayout.CENTER)
        add(toolbar("AcadusZoteroItems", addAction, addAllAction, openAction, refreshAction, helpAction).component, BorderLayout.EAST)
    }

    private fun toolbar(place: String, vararg actions: com.intellij.openapi.actionSystem.AnAction) =
        ActionManager.getInstance().createActionToolbar(place, DefaultActionGroup(*actions), true).apply { targetComponent = this@ZoteroReferencesPanel }

    private fun scroll(c: JComponent) = JBScrollPane(c).apply { border = JBUI.Borders.empty() }

    // --- Actions -----------------------------------------------------------------------------

    private abstract inner class PanelAction(text: String, description: String, icon: Icon, showText: Boolean = false) :
        DumbAwareAction(text, description, icon) {
        init {
            if (showText) templatePresentation.putClientProperty(ActionUtil.SHOW_TEXT_IN_TOOLBAR, true)
        }
        override fun getActionUpdateThread() = ActionUpdateThread.EDT
    }

    private val addAction = object : PanelAction("Add to Bibliography", "Add the selected items to the project's .bib file", AllIcons.General.Add, showText = true) {
        override fun update(e: AnActionEvent) {
            e.presentation.isEnabled = itemsList.selectedValuesList.any { it.key !in trackedKeys }
        }
        override fun actionPerformed(e: AnActionEvent) = addToBibliography(itemsList.selectedValuesList.filter { it.key !in trackedKeys })
    }

    private val addAllAction = object : PanelAction("Add All in Collection", "Add every item in this collection to the .bib file", AllIcons.Actions.AddList) {
        override fun update(e: AnActionEvent) {
            e.presentation.isEnabled = currentCollection != null && currentQuery == null && (0 until itemsModel.size()).any { itemsModel[it].key !in trackedKeys }
        }
        override fun actionPerformed(e: AnActionEvent) = addAllInCollection()
    }

    private val openAction = object : PanelAction("Open in Zotero", "Show the selected item in the Zotero app", AllIcons.Ide.External_link_arrow) {
        override fun update(e: AnActionEvent) { e.presentation.isEnabled = itemsList.selectedValue != null }
        override fun actionPerformed(e: AnActionEvent) { itemsList.selectedValue?.let { BrowserUtil.browse(adapter.itemLink(it.library, it.key)) } }
    }

    private val refreshAction = object : PanelAction("Refresh", "Fetch the libraries and collections from Zotero again", AllIcons.Actions.Refresh) {
        override fun actionPerformed(e: AnActionEvent) {
            reloadLibraries()
            reloadTrackedReferences()
        }
    }

    private val helpAction = object : PanelAction("Help", "How the Zotero integration works", AllIcons.Actions.Help) {
        override fun actionPerformed(e: AnActionEvent) = BrowserUtil.browse(AcadusWebHelpProvider.urlFor(AcadusWebHelpProvider.TOPIC_ZOTERO))
    }

    private val removeAction = object : PanelAction("Remove from Bibliography", "Remove the selected reference from the .bib file", AllIcons.General.Remove) {
        override fun update(e: AnActionEvent) { e.presentation.isEnabled = trackedList.selectedValue != null }
        override fun actionPerformed(e: AnActionEvent) = removeSelectedReference()
    }

    private val resolveAction = object : PanelAction("Resolve Conflicts…", "Review entries that changed outside Acadus", AllIcons.General.Warning, showText = true) {
        override fun update(e: AnActionEvent) {
            e.presentation.isEnabledAndVisible = conflicts.isNotEmpty()
            e.presentation.text = "Resolve ${conflicts.size}…"
        }
        override fun actionPerformed(e: AnActionEvent) = resolveConflicts()
    }

    // Built after the actions above, which the toolbars need.
    init {
        tree.isRootVisible = false
        tree.showsRootHandles = true
        tree.selectionModel.selectionMode = TreeSelectionModel.SINGLE_TREE_SELECTION
        tree.cellRenderer = LibraryRenderer()
        tree.emptyText.text = "Loading libraries…"

        itemsList.selectionMode = ListSelectionModel.MULTIPLE_INTERVAL_SELECTION
        itemsList.cellRenderer = ItemRenderer()
        trackedList.selectionMode = ListSelectionModel.SINGLE_SELECTION
        trackedList.cellRenderer = TrackedRenderer()
        trackedList.emptyText.text = "No references added yet"
        trackedList.emptyText.appendSecondaryText("Add papers from a collection or a search above.", SimpleTextAttributes.GRAYED_ATTRIBUTES, null)

        add(topBar(), BorderLayout.NORTH)
        val browser = OnePixelSplitter(false, 0.32f).apply {
            firstComponent = scroll(tree)
            secondComponent = JPanel(BorderLayout()).apply {
                add(itemsHeader.apply { border = JBUI.Borders.empty(6, 8, 4, 8); font = JBUI.Fonts.label().asBold() }, BorderLayout.NORTH)
                add(scroll(itemsList), BorderLayout.CENTER)
            }
        }
        val bottom = JPanel(BorderLayout()).apply {
            add(JPanel(BorderLayout()).apply {
                border = JBUI.Borders.empty(2, 8, 0, 4)
                add(trackedHeader.apply { font = JBUI.Fonts.label().asBold() }, BorderLayout.WEST)
                add(toolbar("AcadusZoteroTracked", removeAction, resolveAction).component, BorderLayout.EAST)
            }, BorderLayout.NORTH)
            add(scroll(trackedList), BorderLayout.CENTER)
            add(status, BorderLayout.SOUTH)
        }
        add(OnePixelSplitter(true, 0.62f).apply {
            firstComponent = browser
            secondComponent = bottom
        }, BorderLayout.CENTER)

        wireEvents()
        showItemsPlaceholder()
        reloadLibraries()
        reloadTrackedReferences()
    }

    private fun wireEvents() {
        searchField.textEditor.addKeyListener(object : KeyAdapter() {
            override fun keyPressed(e: KeyEvent) {
                if (e.keyCode == KeyEvent.VK_ENTER) runSearch()
            }
        })
        searchField.addDocumentListener(object : com.intellij.ui.DocumentAdapter() {
            // Clearing the field goes back to the selected collection.
            override fun textChanged(e: javax.swing.event.DocumentEvent) {
                if (searchField.text.isBlank() && currentQuery != null) {
                    currentQuery = null
                    currentCollection?.let { loadCollection(it) } ?: showItemsPlaceholder()
                }
            }
        })
        libraryBox.addActionListener { if (currentQuery != null) runSearch() }
        tree.addTreeSelectionListener {
            val collection = (tree.lastSelectedPathComponent as? DefaultMutableTreeNode)?.userObject as? ZoteroCollection
            if (collection != null) {
                searchField.text = ""
                currentQuery = null
                loadCollection(collection)
            }
        }
        itemsList.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2 && javax.swing.SwingUtilities.isLeftMouseButton(e)) {
                    itemsList.selectedValue?.let { BrowserUtil.browse(adapter.itemLink(it.library, it.key)) }
                }
            }
            override fun mousePressed(e: MouseEvent) = itemsPopup(e)
            override fun mouseReleased(e: MouseEvent) = itemsPopup(e)
        })
    }

    // Popup triggers fire on press on macOS and Linux and on release on Windows, hence both.
    private fun itemsPopup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val index = itemsList.locationToIndex(e.point).takeIf { it >= 0 } ?: return
        if (index !in itemsList.selectedIndices) itemsList.selectedIndex = index
        val selected = itemsList.selectedValuesList
        JBPopupMenu().apply {
            val toAdd = selected.filter { it.key !in trackedKeys }
            if (toAdd.isNotEmpty()) add(javax.swing.JMenuItem(if (toAdd.size == 1) "Add to Bibliography" else "Add ${toAdd.size} to Bibliography").apply { addActionListener { addToBibliography(toAdd) } })
            add(javax.swing.JMenuItem("Open in Zotero").apply { addActionListener { selected.firstOrNull()?.let { BrowserUtil.browse(adapter.itemLink(it.library, it.key)) } } })
            selected.firstOrNull()?.doi?.takeIf { it.isNotBlank() }?.let { doi ->
                add(javax.swing.JMenuItem("Open DOI").apply { addActionListener { BrowserUtil.browse("https://doi.org/$doi") } })
            }
        }.show(e.component, e.x, e.y)
    }

    // --- Loading -----------------------------------------------------------------------------

    private fun showItemsPlaceholder() {
        itemsModel.clear()
        itemsHeader.text = "Items"
        itemsList.emptyText.clear()
        if (!reachable) {
            itemsList.emptyText.appendLine("Zotero isn't reachable")
            itemsList.emptyText.appendLine("Start the Zotero app and turn on Settings > Advanced > Allow other applications", SimpleTextAttributes.GRAYED_ATTRIBUTES, null)
            itemsList.emptyText.appendLine("Retry", SimpleTextAttributes.LINK_PLAIN_ATTRIBUTES) { reloadLibraries() }
            itemsList.emptyText.appendLine("Connection settings", SimpleTextAttributes.LINK_PLAIN_ATTRIBUTES) {
                ShowSettingsUtil.getInstance().showSettingsDialog(project, AcadusConfigurable::class.java)
            }
        } else {
            itemsList.emptyText.appendLine("Pick a collection on the left")
            itemsList.emptyText.appendLine("or search the library above.", SimpleTextAttributes.GRAYED_ATTRIBUTES, null)
        }
    }

    /** Every library the account can see and each library's whole collection tree, in one fetch. */
    private fun reloadLibraries() {
        tree.setPaintBusy(true)
        ApplicationManager.getApplication().executeOnPooledThread {
            val connection = adapter.testConnection()
            val libraries = if (connection.connected) adapter.fetchLibraries() else emptyList()
            val nodes = libraries.map { library ->
                val libraryNode = DefaultMutableTreeNode(library)
                val collections = adapter.fetchCollections(library)
                val byKey = collections.associate { it.key to DefaultMutableTreeNode(it) }
                collections.forEach { c -> (c.parentKey?.let { byKey[it] } ?: libraryNode).add(byKey.getValue(c.key)) }
                libraryNode
            }
            ApplicationManager.getApplication().invokeLater({
                tree.setPaintBusy(false)
                reachable = connection.connected
                val previous = libraryModel.selectedItem as? ZoteroLibrary
                libraryModel.removeAllElements()
                (libraries.ifEmpty { listOf(ZoteroLibrary.personal()) }).forEach { libraryModel.addElement(it) }
                libraryModel.selectedItem = libraries.firstOrNull { it.id == previous?.id && it.isGroup == previous.isGroup } ?: libraries.firstOrNull()
                treeRoot.removeAllChildren()
                nodes.forEach { treeRoot.add(it) }
                treeModel.reload()
                for (i in 0 until treeRoot.childCount) tree.expandPath(TreePath(arrayOf(treeRoot, treeRoot.getChildAt(i))))
                tree.emptyText.text = if (reachable) "No libraries" else "Zotero isn't reachable"
                if (!reachable) status.text = connection.detail
                if (currentCollection == null && currentQuery == null) showItemsPlaceholder()
            }, { project.isDisposed })
        }
    }

    private fun loadCollection(collection: ZoteroCollection) {
        currentCollection = collection
        itemsHeader.text = collection.name
        itemsModel.clear()
        itemsList.emptyText.text = "Loading…"
        itemsList.setPaintBusy(true)
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = adapter.fetchCollectionItems(collection.library, collection.key)
            ApplicationManager.getApplication().invokeLater({
                if (currentCollection != collection || currentQuery != null) return@invokeLater
                itemsList.setPaintBusy(false)
                result.items.forEach { itemsModel.addElement(it) }
                itemsList.emptyText.text = result.error ?: "This collection has no items"
                itemsHeader.text = "${collection.name} (${plural(result.items.size, "item")}" + (if (result.truncated) ", first 500 shown" else "") + ")"
            }, { project.isDisposed })
        }
    }

    private fun runSearch() {
        val query = searchField.text.trim()
        if (query.isEmpty()) return
        val library = libraryModel.selectedItem as? ZoteroLibrary ?: ZoteroLibrary.personal()
        currentQuery = query
        itemsHeader.text = "Searching ${library.name}…"
        itemsModel.clear()
        itemsList.setPaintBusy(true)
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = adapter.searchItems(library, query)
            ApplicationManager.getApplication().invokeLater({
                if (currentQuery != query) return@invokeLater
                itemsList.setPaintBusy(false)
                result.items.forEach { itemsModel.addElement(it) }
                itemsHeader.text = "${plural(result.items.size, "result")} for “$query” in ${library.name}"
                itemsList.emptyText.text = result.error ?: "Nothing matches “$query”"
            }, { project.isDisposed })
        }
    }

    // --- Changing the .bib file --------------------------------------------------------------

    private fun addToBibliography(items: List<ZoteroItem>) {
        if (items.isEmpty()) return
        status.text = "Adding ${plural(items.size, "reference")}…"
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcomes = bibSync.addReferences(items)
            val declared = bibSync.isBibliographyDeclared()
            ApplicationManager.getApplication().invokeLater({
                report(outcomes, declared)
                reloadTrackedReferences()
            }, { project.isDisposed })
        }
    }

    private fun addAllInCollection() {
        val collection = currentCollection ?: return
        val items = (0 until itemsModel.size()).map { itemsModel[it] }.filter { it.key !in trackedKeys }
        if (items.isEmpty()) return
        val confirmed = Messages.showYesNoDialog(
            project, "Add ${plural(items.size, "reference")} from “${collection.name}” (${collection.library.name}) to the bibliography?",
            "Zotero", Messages.getQuestionIcon()
        ) == Messages.YES
        if (confirmed) addToBibliography(items)
    }

    private fun report(outcomes: List<BibSyncOutcome>, bibliographyDeclared: Boolean) {
        val added = outcomes.count { it.success }
        val failed = outcomes.filterNot { it.success }
        status.text = buildString {
            append(if (outcomes.size == 1) outcomes.single().message else if (failed.isEmpty()) "${plural(added, "reference")} added." else "$added added, ${failed.size} not added.")
            if (added > 0 && !bibliographyDeclared) append(" The manuscript has no \\bibliography{} or \\addbibresource{} for it yet.")
        }
        if (failed.isNotEmpty() && outcomes.size > 1) {
            Messages.showWarningDialog(project, failed.joinToString("\n") { it.message }, "Zotero")
        }
    }

    private fun removeSelectedReference() {
        val selected = trackedList.selectedValue ?: return
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcome = bibSync.removeReference(selected.citeKey)
            ApplicationManager.getApplication().invokeLater({
                if (outcome.needsConflictResolution) Messages.showWarningDialog(project, outcome.message, "Zotero")
                else status.text = outcome.message
                if (outcome.success) reloadTrackedReferences()
            }, { project.isDisposed })
        }
    }

    private fun resolveConflicts() {
        val current = conflicts.values.toList()
        if (current.isEmpty()) return
        val candidates = current.map {
            val label = if (it.kind == BibConflictKind.DELETED_EXTERNALLY) "${it.citeKey} (deleted)" else "${it.citeKey} (modified)"
            DiffCandidate(label, it.currentText, it.trackedText)
        }
        val dialog = PartialAcceptDiffDialog(project, candidates)
        if (!dialog.showAndGet()) return
        val resolutions = dialog.results().mapKeys { (label, _) -> label.substringBefore(" (") }
        ApplicationManager.getApplication().executeOnPooledThread {
            bibSync.applyConflictResolutions(resolutions)
            ApplicationManager.getApplication().invokeLater({
                status.text = "${plural(resolutions.size, "conflict")} resolved."
                reloadTrackedReferences()
            }, { project.isDisposed })
        }
    }

    /** Reloads the tracked references and their conflicts, off the EDT. */
    fun reloadTrackedReferences() {
        ApplicationManager.getApplication().executeOnPooledThread {
            val tracked = bibSync.trackedReferences()
            val found = bibSync.detectConflicts().associateBy { it.citeKey }
            val bibName = runCatching { project.service<BibSyncService>().bibliographyFiles().firstOrNull()?.name }.getOrNull()
            ApplicationManager.getApplication().invokeLater({
                conflicts = found
                trackedKeys = tracked.map { it.zoteroKey }.toSet()
                trackedModel.clear()
                tracked.sortedBy { it.citeKey }.forEach { trackedModel.addElement(it) }
                trackedHeader.text = "In ${bibName ?: "the .bib file"} (${tracked.size})" +
                    if (found.isNotEmpty()) ", ${plural(found.size, "conflict")}" else ""
                itemsList.repaint()
            }, { project.isDisposed })
        }
    }

    // --- Rendering ---------------------------------------------------------------------------

    /** Two lines per item: an icon and the title, then authors, year, and DOI; a check when the .bib has it. */
    private inner class ItemRenderer : ListCellRenderer<ZoteroItem> {
        private val title = SimpleColoredComponent()
        private val meta = SimpleColoredComponent()
        private val inBib = JBLabel()
        private val panel = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(5, 8)
            add(JPanel(BorderLayout()).apply {
                isOpaque = false
                add(title, BorderLayout.NORTH)
                add(meta, BorderLayout.SOUTH)
            }, BorderLayout.CENTER)
            add(inBib, BorderLayout.EAST)
        }

        override fun getListCellRendererComponent(list: JList<out ZoteroItem>, value: ZoteroItem, index: Int, selected: Boolean, focus: Boolean): Component {
            val bg = UIUtil.getListBackground(selected, list.hasFocus())
            val fg = UIUtil.getListForeground(selected, list.hasFocus())
            panel.background = bg
            title.clear(); meta.clear()
            title.background = bg; meta.background = bg
            title.icon = itemIcon(value.itemType)
            title.append(value.title.ifBlank { "Untitled" }, SimpleTextAttributes(SimpleTextAttributes.STYLE_BOLD, fg))
            meta.ipad = JBUI.insetsLeft(title.icon?.iconWidth?.plus(title.iconTextGap) ?: 0)
            val details = listOfNotNull(value.creatorSummary.ifBlank { null }, value.date.take(4).ifBlank { null }, value.doi.ifBlank { null }?.let { "doi:$it" })
            meta.append(details.joinToString(", ").ifBlank { value.itemType }, if (selected) SimpleTextAttributes(SimpleTextAttributes.STYLE_PLAIN, fg) else SimpleTextAttributes.GRAYED_ATTRIBUTES)
            val tracked = value.key in trackedKeys
            inBib.icon = if (tracked) AllIcons.General.InspectionsOK else null
            inBib.toolTipText = if (tracked) "In the bibliography" else null
            panel.toolTipText = value.title
            return panel
        }
    }

    private inner class TrackedRenderer : ColoredListCellRenderer<TrackedReference>() {
        override fun customizeCellRenderer(list: JList<out TrackedReference>, value: TrackedReference, index: Int, selected: Boolean, focus: Boolean) {
            val conflict = conflicts[value.citeKey]
            icon = when (conflict?.kind) {
                BibConflictKind.MODIFIED_EXTERNALLY -> AllIcons.General.Warning
                BibConflictKind.DELETED_EXTERNALLY -> AllIcons.General.Error
                null -> AllIcons.General.InspectionsOK
            }
            append(value.citeKey, SimpleTextAttributes.REGULAR_BOLD_ATTRIBUTES)
            bibTitle(value.lastSyncedEntryText)?.let { append("  $it", SimpleTextAttributes.GRAYED_ATTRIBUTES) }
            when (conflict?.kind) {
                BibConflictKind.MODIFIED_EXTERNALLY -> append("  edited outside Acadus", SimpleTextAttributes.ERROR_ATTRIBUTES)
                BibConflictKind.DELETED_EXTERNALLY -> append("  deleted from the .bib file", SimpleTextAttributes.ERROR_ATTRIBUTES)
                null -> {}
            }
            if (value.libraryIsGroup) append("  ${value.libraryName}", SimpleTextAttributes.GRAYED_SMALL_ATTRIBUTES)
        }
    }

    private class LibraryRenderer : ColoredTreeCellRenderer() {
        override fun customizeCellRenderer(tree: JTree, value: Any?, selected: Boolean, expanded: Boolean, leaf: Boolean, row: Int, hasFocus: Boolean) {
            when (val node = (value as? DefaultMutableTreeNode)?.userObject) {
                is ZoteroLibrary -> {
                    icon = if (node.isGroup) AllIcons.General.User else AllIcons.Nodes.PpLib
                    append(node.name, SimpleTextAttributes.REGULAR_BOLD_ATTRIBUTES)
                }
                is ZoteroCollection -> {
                    icon = AllIcons.Nodes.Folder
                    append(node.name)
                }
                else -> append(value?.toString().orEmpty())
            }
        }
    }

    private companion object {
        fun itemIcon(type: String): Icon = when (type) {
            "book", "bookSection" -> AllIcons.Nodes.PpLib
            "webpage", "blogPost" -> AllIcons.General.Web
            "computerProgram", "dataset" -> AllIcons.Nodes.DataTables
            else -> AllIcons.FileTypes.Text
        }

        /** The title field of a BibTeX entry, braces dropped. */
        fun bibTitle(entry: String): String? =
            Regex("""(?is)\btitle\s*=\s*[{"](.+?)[}"]\s*,?\s*\n""").find(entry)?.groupValues?.get(1)
                ?.replace(Regex("[{}]"), "")?.replace(Regex("\\s+"), " ")?.trim()?.ifBlank { null }

        fun plural(n: Int, noun: String) = "$n $noun" + if (n == 1) "" else "s"
    }
}
