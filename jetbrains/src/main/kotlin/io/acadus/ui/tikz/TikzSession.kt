package io.acadus.ui.tikz

import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.ScrollType
import com.intellij.openapi.editor.event.CaretEvent
import com.intellij.openapi.editor.event.CaretListener
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.editor.event.SelectionEvent
import com.intellij.openapi.editor.event.SelectionListener
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.RangeMarker
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileDeleteEvent
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.openapi.vfs.newvfs.events.VFileMoveEvent
import com.intellij.openapi.vfs.newvfs.events.VFilePropertyChangeEvent
import com.intellij.util.Alarm
import com.intellij.util.concurrency.AppExecutorUtil
import io.acadus.engine.tikz.TikzCompile
import io.acadus.engine.tikz.TikzContext
import io.acadus.engine.tikz.TikzDropped
import io.acadus.engine.tikz.TikzValues
import io.acadus.engine.tikz.TikzGraphicsService
import io.acadus.engine.tikz.TikzImport
import io.acadus.engine.tikz.TikzTex
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean

/** What a session asks of the IDE's windows and dialogs. Each call may come from a background thread. */
interface TikzHostUi {
    fun confirm(title: String, message: String, confirmLabel: String): Boolean

    /** The image files the person chose in a file dialog. Empty when cancelled. */
    fun pickImages(folder: Path): List<Path>

    /** Where to write an export. Null when cancelled. */
    fun chooseExportTarget(folder: Path, name: String, extension: String): Path?

    fun error(message: String)

    /** Called on the EDT. */
    fun openSource(file: VirtualFile, from: Int?, to: Int?)

    /** Called on the EDT. */
    fun history(redo: Boolean)

    /** A field of the page that takes typing gained or lost the focus. Any thread. */
    fun textFocus(field: Boolean) {}

    /** The diagram's file is gone. Called on the EDT. */
    fun close()

    /** Whether a caret move in [editor] is the person's, and so selects in the diagram. */
    fun isUserEditor(editor: Editor): Boolean = editor.contentComponent.hasFocus()
}

/**
 * The host of one diagram editor: one picture of one document. The document is the only truth; the page gets
 * it in `open` and `document` events and changes it with `applyChange`. The same contract as the VS Code host
 * (`extension/src/tikz/session.ts`). Independent of the embedded browser, which only carries the messages.
 */
class TikzSession(
    private val project: Project,
    val file: VirtualFile,
    val document: Document,
    figureIndex: Int,
    private val services: TikzServices,
    private val ui: TikzHostUi,
    private val send: (JsonObject) -> Unit,
    private val background: Executor = AppExecutorUtil.getAppExecutorService(),
    private val onEdt: (Runnable) -> Unit = { ApplicationManager.getApplication().invokeLater(it, ModalityState.nonModal()) },
) : Disposable {

    private val workspace = services.workspace

    /** The `\begin` of the picture shown; it moves with the text around it. */
    private var anchor: RangeMarker? = null

    @Volatile
    var figureIndex: Int = 0
        private set

    @Volatile
    private var context: TikzContext? = null

    @Volatile
    private var opened = false

    @Volatile
    private var disposed = false

    @Volatile
    private var ownPreamble = false

    /** The `\\acadusvalue` ids of the context the page has. */
    @Volatile
    private var valueIds = emptyList<String>()

    /** Image names the page asked for, with the revision it has. */
    private val graphics = java.util.concurrent.ConcurrentHashMap<String, String>()

    private val publishPending = AtomicBoolean()
    private val selectionPending = AtomicBoolean()
    private var selectingInSource = false
    private val contextAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    private val graphicsAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)

    private val path: Path? get() = file.fileSystem.getNioPath(file)

    /** The path services read: the file's own, or a stand-in in the project for a file that is not on disk. */
    private val servicePath: Path get() = path ?: workspace.root.resolve(file.name)

    init {
        showFigure(figureIndex)
        services.sessions.add(this)
        listen()
    }

    override fun dispose() {
        disposed = true
        anchor?.dispose()
        anchor = null
        services.sessions.remove(this)
    }

    // ---- Messages

    /** A message from the page. Any thread. */
    fun receive(text: String) {
        if (disposed) return
        when (val message = TikzMessages.parse(text)) {
            null -> LOG.warn("TikZ editor: a message of ${text.length} characters was refused")
            is TikzMessages.Message.Call -> call(message.id, message.request)
            TikzMessages.Message.Ready -> background.execute { sendOpen() }
            is TikzMessages.Message.Selection -> edt { selectInSource(message.ranges) }
            is TikzMessages.Message.OpenSource -> edt { openSource(message.range) }
            is TikzMessages.Message.Figure -> edt { showFigure(message.index) }
            is TikzMessages.Message.TextFocus -> ui.textFocus(message.field)
            TikzMessages.Message.Undo -> edt { ui.history(redo = false) }
            TikzMessages.Message.Redo -> edt { ui.history(redo = true) }
            is TikzMessages.Message.SetSettings -> edt { saveSettings(message.settings) }
            is TikzMessages.Message.Error -> LOG.warn("TikZ editor: ${message.message}")
        }
    }

    private fun edt(work: () -> Unit) = onEdt { if (!disposed && !project.isDisposed) work() }

    private fun emit(name: String, payload: JsonElement) {
        if (!disposed) send(TikzMessages.event(name, payload))
    }

    private fun call(id: Long, request: TikzMessages.Request) {
        fun answer(work: () -> JsonElement) {
            val message = try {
                TikzMessages.response(id, work())
            } catch (e: com.intellij.openapi.progress.ProcessCanceledException) {
                throw e
            } catch (e: Exception) {
                LOG.warn("TikZ editor: a request failed", e)
                TikzMessages.failure(id, e.message ?: e.toString())
            }
            if (!disposed) send(message)
        }
        when (request) {
            // The check and the edit run in one EDT task, so no other change can slip in.
            is TikzMessages.Request.ApplyChange -> edt { answer { applyChange(request) } }
            is TikzMessages.Request.Refused -> send(TikzMessages.failure(id, request.reason))
            else -> background.execute {
                if (disposed || project.isDisposed) return@execute
                answer {
                    when (request) {
                        is TikzMessages.Request.LoadGraphics -> loadGraphics(request.names)
                        is TikzMessages.Request.ImportImage -> importImage(request.name, request.dataBase64)
                        is TikzMessages.Request.PickImages -> pickImages()
                        is TikzMessages.Request.ImportUris -> importUris(request.uris)
                        is TikzMessages.Request.RenderPreview -> renderPreview()
                        is TikzMessages.Request.AddLibraries -> JsonPrimitive(addLibraries(request.libraries))
                        is TikzMessages.Request.ExportPicture -> JsonPrimitive(exportPicture(request.format))
                        is TikzMessages.Request.IconStatus -> TikzMessages.iconStatus(services.icons.status())
                        is TikzMessages.Request.SearchIcons -> TikzMessages.iconSearch(services.icons.search(request.query))
                        is TikzMessages.Request.SetOnlineIcons -> TikzMessages.iconStatus(services.icons.setOnline(request.online))
                        is TikzMessages.Request.ChangeIconPack -> TikzMessages.iconStatus(
                            if (request.installed) services.icons.install(request.id) else services.icons.remove(request.id),
                        )
                        is TikzMessages.Request.ApplyChange, is TikzMessages.Request.Refused -> error("handled above")
                    }
                }
            }
        }
    }

    // ---- The document

    private fun text(): String = ReadAction.compute<String, RuntimeException> { document.text }

    private fun version(text: String): Int = services.versions.of(file.url, text)

    val editable: Boolean get() = file.isValid && file.isWritable && document.isWritable

    /** Shows another picture of the document. Returns whether there is one at [index]. EDT. */
    fun showFigure(index: Int): Boolean {
        val starts = TikzTex.findPictures(text()).map { it.from }
        val chosen = index.coerceIn(0, maxOf(0, starts.size - 1))
        follow(chosen, starts.getOrElse(chosen) { 0 })
        return chosen == index && starts.isNotEmpty()
    }

    private fun follow(index: Int, start: Int) {
        figureIndex = index
        anchor?.dispose()
        anchor = ReadAction.compute<RangeMarker, RuntimeException> {
            val from = start.coerceIn(0, document.textLength)
            document.createRangeMarker(from, minOf(document.textLength, from + 1))
        }
    }

    /** Shows [index] and tells the page, for a picture chosen outside it. EDT. */
    fun show(index: Int) {
        showFigure(index)
        background.execute { sendOpen() }
    }

    private fun loadContext(): TikzContext {
        val source = text()
        ownPreamble = TikzTex.hasOwnPreamble(source)
        valueIds = TikzValues.referenced(source)
        return services.contexts.contextFor(servicePath, source).also { context = it }
    }

    private fun sendOpen() {
        if (disposed) return
        try {
            val context = loadContext()
            val source = text()
            opened = true
            emit("open", buildJsonObject {
                put("source", source)
                put("version", version(source))
                put("title", file.name)
                put("figureIndex", figureIndex)
                put("context", context.context)
                put("editable", editable)
                put("settings", TikzMessages.settings(TikzSettingsStore.load()))
                putJsonArray("paperWidths") {
                    context.paperWidths.forEach { width -> add(buildJsonObject { put("label", width.label); put("widthPt", width.widthPt) }) }
                }
                put("icons", true)
            })
        } catch (e: com.intellij.openapi.progress.ProcessCanceledException) {
            throw e
        } catch (e: Exception) {
            LOG.warn("TikZ editor: the diagram could not be opened", e)
            ui.error("The diagram could not be opened: ${e.message ?: e}")
        }
    }

    private fun emitDocument(source: String = text()) {
        emit("document", buildJsonObject {
            put("source", source)
            put("version", version(source))
            put("context", context?.context ?: "")
        })
    }

    /** Tells the page about the document after it changed. EDT. */
    private fun publish() {
        publishPending.set(false)
        if (disposed || !opened) return
        val source = text()
        val starts = TikzTex.findPictures(source).map { it.from }
        var index = anchor?.takeIf { it.isValid }?.let { starts.indexOf(it.startOffset) } ?: -1
        // The `\begin` itself was replaced: the place in the document decides.
        if (index < 0) index = figureIndex.coerceIn(0, maxOf(0, starts.size - 1))
        val moved = index != figureIndex
        follow(index, starts.getOrElse(index) { 0 })
        if (TikzTex.hasOwnPreamble(source) != ownPreamble || TikzValues.referenced(source) != valueIds) scheduleContext()
        // The picture moved to another place in the document, which only `open` can say.
        if (moved) background.execute { sendOpen() } else emitDocument(source)
    }

    private fun applyChange(change: TikzMessages.Request.ApplyChange): JsonObject {
        fun refused(reason: String, stale: Boolean = false) = buildJsonObject {
            put("ok", false)
            put("stale", stale)
            put("reason", reason)
        }
        if (!editable) return refused("This file is read only.")
        val source = text()
        if (change.baseVersion != version(source) || change.range.to > source.length) {
            emitDocument(source)
            return refused("The document changed meanwhile.", stale = true)
        }
        // One command for each change: one undo step with the change's name.
        WriteCommandAction.writeCommandAction(project)
            .withName(change.label)
            .run<RuntimeException> { document.replaceString(change.range.from, change.range.to, change.text) }
        return buildJsonObject {
            put("ok", true)
            put("version", version(text()))
        }
    }

    private fun saveSettings(settings: TikzMessages.Settings) {
        if (settings == TikzSettingsStore.load()) return
        TikzSettingsStore.save(settings)
        services.sessions.forEach { if (it.opened) it.emit("settings", TikzMessages.settings(settings)) }
    }

    // ---- Selection

    private fun selectInSource(ranges: List<TikzMessages.Range>) {
        if (ranges.isEmpty()) return
        val editor = EditorFactory.getInstance().getEditors(document, project).firstOrNull() ?: return
        selectingInSource = true
        try {
            val length = document.textLength
            val carets = editor.caretModel
            carets.removeSecondaryCarets()
            ranges.forEachIndexed { i, range ->
                val from = range.from.coerceAtMost(length)
                val to = range.to.coerceAtMost(length)
                val caret = if (i == 0) carets.primaryCaret.also { it.moveToOffset(to) }
                else carets.addCaret(editor.offsetToVisualPosition(to), false) ?: return@forEachIndexed
                caret.setSelection(from, to)
            }
            editor.scrollingModel.scrollTo(editor.offsetToLogicalPosition(ranges[0].from.coerceAtMost(length)), ScrollType.MAKE_VISIBLE)
        } finally {
            selectingInSource = false
        }
    }

    private fun sourceSelectionChanged(editor: Editor) {
        if (!opened || selectingInSource || editor.document !== document || editor.project != project) return
        if (!ui.isUserEditor(editor)) return
        if (!selectionPending.compareAndSet(false, true)) return
        // After the caret and the selection of one keystroke or click have both moved.
        edt {
            selectionPending.set(false)
            if (editor.isDisposed) return@edt
            val caret = editor.caretModel.primaryCaret
            val from = caret.selectionStart
            val picture = TikzTex.findPictures(text()).getOrNull(figureIndex) ?: return@edt
            if (from < picture.from || from > picture.to) return@edt
            emit("sourceSelection", buildJsonObject {
                put("range", buildJsonObject {
                    put("from", from)
                    put("to", caret.selectionEnd)
                })
            })
        }
    }

    private fun openSource(range: TikzMessages.Range?) {
        val length = document.textLength
        val picture = TikzTex.findPictures(text()).getOrNull(figureIndex)
        val from = range?.from ?: picture?.from
        val to = range?.to ?: picture?.from
        ui.openSource(file, from?.coerceAtMost(length), to?.coerceAtMost(length))
    }

    // ---- Watching

    private fun listen() {
        val multicaster = EditorFactory.getInstance().eventMulticaster
        multicaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                if (event.document === document) {
                    if (publishPending.compareAndSet(false, true)) edt { publish() }
                    return
                }
                // Unsaved changes of the preamble count, as they do for the preview.
                val changed = FileDocumentManager.getInstance().getFile(event.document) ?: return
                if (PREAMBLE_FILE.containsMatchIn(changed.name) && inProject(changed)) scheduleContext()
            }
        }, this)
        multicaster.addCaretListener(object : CaretListener {
            override fun caretPositionChanged(event: CaretEvent) = sourceSelectionChanged(event.editor)
        }, this)
        multicaster.addSelectionListener(object : SelectionListener {
            override fun selectionChanged(e: SelectionEvent) = sourceSelectionChanged(e.editor)
        }, this)
        val connection = project.messageBus.connect(this)
        connection.subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) {
                for (event in events) fileChanged(event)
            }
        })
    }

    private fun inProject(changed: VirtualFile): Boolean =
        changed.fileSystem.getNioPath(changed)?.let { it.startsWith(workspace.root) } == true

    private fun fileChanged(event: VFileEvent) {
        if (event.file == file) {
            when {
                event is VFileDeleteEvent -> edt { ui.close() }
                event is VFileMoveEvent || (event is VFilePropertyChangeEvent && event.propertyName == VirtualFile.PROP_NAME) ->
                    background.execute { if (opened) sendOpen() }
                event is VFilePropertyChangeEvent && event.propertyName == VirtualFile.PROP_WRITABLE ->
                    background.execute { if (opened) sendOpen() }
            }
            return
        }
        if (!event.path.startsWith(workspace.root.toString())) return
        when {
            PREAMBLE_FILE.containsMatchIn(event.path) -> scheduleContext()
            IMAGE_FILE.containsMatchIn(event.path) -> scheduleGraphics()
        }
    }

    private fun scheduleContext() {
        if (disposed) return
        contextAlarm.cancelAllRequests()
        contextAlarm.addRequest({ refreshContext() }, CONTEXT_DELAY_MS)
    }

    /** Sends the page a new preamble when it changed. A background thread. */
    fun refreshContext() {
        if (!opened || disposed || project.isDisposed) return
        val before = context
        try {
            val after = loadContext()
            if (after.context == before?.context && after.rootFile == before.rootFile) return
            emitDocument()
            scheduleGraphics()
        } catch (e: IOException) {
            LOG.warn("TikZ editor: the preamble could not be read", e)
        }
    }

    // ---- Images

    private fun loadGraphics(names: List<String>): JsonObject {
        val assets = services.graphics.load(servicePath, names, text())
        assets.forEach { (name, asset) -> graphics[name] = asset.stamp }
        return buildJsonObject { assets.forEach { (name, asset) -> put(name, TikzMessages.asset(asset)) } }
    }

    private fun scheduleGraphics() {
        if (disposed || graphics.isEmpty()) return
        graphicsAlarm.cancelAllRequests()
        graphicsAlarm.addRequest({ refreshGraphics() }, GRAPHICS_DELAY_MS)
    }

    /** Tells the page which of its images are different now. A background thread. */
    fun refreshGraphics() {
        if (disposed || project.isDisposed) return
        val before = HashMap(graphics)
        loadGraphics(before.keys.toList())
        val changed = before.keys.filter { before[it] != graphics[it] }
        if (changed.isNotEmpty()) emit("graphicsChanged", buildJsonObject { put("names", buildJsonArray { changed.forEach { add(it) } }) })
    }

    private fun imported(result: TikzImport): JsonObject = when (result) {
        is TikzImport.Done -> buildJsonObject {
            refresh(result.file)
            put("ok", true)
            put("image", buildJsonObject {
                put("path", result.path)
                put("asset", TikzMessages.asset(result.asset))
                result.note?.let { put("note", it) }
            })
        }
        TikzImport.NeedsRaster -> buildJsonObject {
            put("ok", false)
            put("needsRaster", true)
        }
        is TikzImport.Refused -> refusedImport(result.reason)
    }

    private fun refusedImport(reason: String) = buildJsonObject {
        put("ok", false)
        put("needsRaster", false)
        put("reason", reason)
    }

    /** Lets the IDE see a file written next to it. */
    private fun refresh(written: Path) {
        LocalFileSystem.getInstance().refreshAndFindFileByNioFile(written)?.refresh(true, false)
    }

    private fun importBytes(name: String, data: ByteArray): TikzImport = try {
        services.graphics.importImage(servicePath, name, data, text())
    } catch (e: IOException) {
        TikzImport.Refused("The image could not be added: ${e.message ?: e}")
    }

    private fun importImage(name: String, dataBase64: String): JsonObject {
        val limit = TikzGraphicsService.MAX_IMAGE_BYTES
        // Four characters carry three bytes: refuse a huge message before decoding it.
        if (dataBase64.length > limit / 3 * 4 + 8) {
            return refusedImport("The image is too large. Images up to ${limit / (1024 * 1024)} MB can be used.")
        }
        val data = try {
            Base64.getDecoder().decode(dataBase64)
        } catch (_: IllegalArgumentException) {
            return refusedImport("The editor sent no image.")
        }
        return imported(importBytes(name, data))
    }

    private fun pickImages(): JsonElement = buildJsonArray {
        for (source in ui.pickImages(servicePath.parent)) add(importFile(source))
    }

    /** Images dragged in by their URI. Only files of the project are read. */
    private fun importUris(uris: List<String>): JsonElement = buildJsonArray {
        for (uri in uris.take(MAX_DROPPED)) {
            add(
                when (val dropped = TikzDropped.resolve(uri, workspace.root)) {
                    is TikzDropped.Image -> importFile(dropped.file)
                    is TikzDropped.Refused -> refusedImport(dropped.reason)
                },
            )
        }
    }

    private fun importFile(source: Path): JsonObject {
        val name = source.fileName.toString()
        return try {
            if (Files.size(source) > TikzGraphicsService.MAX_IMAGE_BYTES) {
                refusedImport("$name is larger than ${TikzGraphicsService.MAX_IMAGE_BYTES / (1024 * 1024)} MB.")
            } else {
                when (val result = importBytes(name, Files.readAllBytes(source))) {
                    TikzImport.NeedsRaster -> refusedImport(
                        "No program here converts $name to PDF (rsvg-convert, inkscape or cairosvg). " +
                            "Drag it from the file manager onto the canvas to add it as a PNG.",
                    )
                    else -> imported(result)
                }
            }
        } catch (e: IOException) {
            refusedImport("$name could not be read: ${e.message ?: e}")
        }
    }

    // ---- TeX

    private fun renderPreview(): JsonObject {
        val source = text()
        val version = version(source)
        val result = services.preview.preview(servicePath, source, figureIndex)
        return buildJsonObject {
            when (result) {
                is TikzCompile.Done -> {
                    put("ok", true)
                    put("svg", result.data.toString(Charsets.UTF_8))
                    put("durationMs", result.durationMs)
                }
                is TikzCompile.Failed -> {
                    put("ok", false)
                    put("kind", result.kind)
                    put("problems", buildJsonArray {
                        result.problems.forEach { problem ->
                            add(buildJsonObject {
                                put("message", problem.message)
                                problem.line?.let { put("line", it) }
                            })
                        }
                    })
                    result.log?.let { put("log", it) }
                }
            }
            put("version", version)
        }
    }

    private fun exportPicture(format: String): Boolean {
        val own = servicePath
        val stem = own.fileName.toString().substringBeforeLast('.')
        val number = if (figureIndex == 0) "" else "-${figureIndex + 1}"
        // Never suggest the name of the source itself.
        val suffix = if (format == "tex") "-standalone" else ""
        val target = ui.chooseExportTarget(own.parent, "$stem$number$suffix.$format", format) ?: return false
        if (target.toAbsolutePath().normalize() == own.toAbsolutePath().normalize() ||
            (Files.exists(target) && Files.exists(own) && Files.isSameFile(target, own))
        ) {
            ui.error("Choose another file: this one holds the diagram.")
            return false
        }
        return when (val result = services.preview.export(own, text(), figureIndex, format)) {
            is TikzCompile.Failed -> {
                ui.error("The diagram could not be exported. ${result.problems.firstOrNull()?.message ?: "TeX did not finish."}")
                false
            }
            is TikzCompile.Done -> {
                Files.write(target, result.data)
                refresh(target)
                true
            }
        }
    }

    /** Adds `\usetikzlibrary` where the preamble is, after asking. */
    private fun addLibraries(libraries: List<String>): Boolean {
        val context = loadContext()
        val names = TikzTex.missingLibraries(context.inlined, libraries)
        if (names.isEmpty()) return true
        val rootFile = if (context.ownPreamble) null else context.rootFile
        val target = if (rootFile == null) file
        else LocalFileSystem.getInstance().refreshAndFindFileByNioFile(rootFile) ?: return false
        val line = "\\usetikzlibrary{${names.joinToString(",")}}"
        if (!ui.confirm("Add TikZ Libraries", "Add $line to ${target.name}?", "Add")) return false
        var added = false
        ApplicationManager.getApplication().invokeAndWait {
            added = insertInPreamble(project, target, line, "Add TikZ libraries")
        }
        return added
    }

    companion object {
        private const val MAX_DROPPED = 20

        private val LOG = logger<TikzSession>()
        private const val CONTEXT_DELAY_MS = 400
        private const val GRAPHICS_DELAY_MS = 300
        private val PREAMBLE_FILE = Regex("""\.(tex|sty|cls|tikz)$""", RegexOption.IGNORE_CASE)
        private val IMAGE_FILE = Regex("""\.(png|jpe?g|pdf|eps|svg)$""", RegexOption.IGNORE_CASE)

        /** Inserts [line] in the preamble of [target] as one undo step. EDT. False when it is read only. */
        fun insertInPreamble(project: Project, target: VirtualFile, line: String, label: String): Boolean {
            val document = FileDocumentManager.getInstance().getDocument(target) ?: return false
            if (!target.isWritable || !document.isWritable) return false
            val insertion = TikzTex.preambleInsertion(document.text, line)
            WriteCommandAction.writeCommandAction(project)
                .withName(label)
                .run<RuntimeException> { document.insertString(insertion.offset, insertion.text) }
            return true
        }
    }
}
