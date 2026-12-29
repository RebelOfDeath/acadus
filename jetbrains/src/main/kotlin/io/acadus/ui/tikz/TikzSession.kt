package io.acadus.ui.tikz

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.RangeMarker
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.util.Alarm
import com.intellij.util.concurrency.AppExecutorUtil
import io.acadus.engine.tikz.TikzCompile
import io.acadus.engine.tikz.TikzContext
import io.acadus.engine.tikz.TikzValues
import io.acadus.engine.tikz.TikzImport
import io.acadus.engine.tikz.TikzTex
import io.acadus.ui.page.IconMessages
import io.acadus.ui.page.DocumentPageSession
import io.acadus.ui.page.PageHostUi
import io.acadus.ui.page.PageRange
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.Executor

/** What a diagram session asks of the IDE's windows and dialogs. Each call may come from a background thread. */
interface TikzHostUi : PageHostUi {
    fun confirm(title: String, message: String, confirmLabel: String): Boolean

    /** Where to write an export. Null when cancelled. */
    fun chooseExportTarget(folder: Path, name: String, extension: String): Path?
}

/**
 * The host of one diagram editor: one picture of one document. The same contract as the VS Code host
 * (`extension/src/tikz/session.ts`).
 */
class TikzSession(
    project: Project,
    file: VirtualFile,
    document: Document,
    figureIndex: Int,
    private val services: TikzServices,
    private val ui: TikzHostUi,
    send: (JsonObject) -> Unit,
    background: Executor = AppExecutorUtil.getAppExecutorService(),
    onEdt: (Runnable) -> Unit = { ApplicationManager.getApplication().invokeLater(it, ModalityState.nonModal()) },
) : DocumentPageSession(
    project, file, document, services.versions, services.workspace, services.graphics, ui, send, background, onEdt,
) {

    /** The `\begin` of the picture shown; it moves with the text around it. */
    private var anchor: RangeMarker? = null

    @Volatile
    var figureIndex: Int = 0
        private set

    @Volatile
    private var context: TikzContext? = null

    @Volatile
    private var ownPreamble = false

    /** The `\\acadusvalue` ids of the context the page has. */
    @Volatile
    private var valueIds = emptyList<String>()

    /** Image names the page asked for, with the revision it has. */
    private val graphics = java.util.concurrent.ConcurrentHashMap<String, String>()

    private val contextAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    private val graphicsAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)

    init {
        showFigure(figureIndex)
        services.sessions.add(this)
        listen()
    }

    override fun dispose() {
        super.dispose()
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

    private fun call(id: Long, request: TikzMessages.Request) {
        when (request) {
            is TikzMessages.Request.ApplyChange -> answerOnEdt(id) {
                applyChanges(request.baseVersion, listOf(Replacement(request.range, request.text)), request.label)
            }
            is TikzMessages.Request.Refused -> refuse(id, request.reason)
            else -> answerInBackground(id) {
                when (request) {
                    is TikzMessages.Request.LoadGraphics -> loadGraphics(request.names)
                    is TikzMessages.Request.ImportImage -> importImage(request.name, request.dataBase64)
                    is TikzMessages.Request.PickImages -> pickImages()
                    is TikzMessages.Request.ImportUris -> importUris(request.uris)
                    is TikzMessages.Request.RenderPreview -> renderPreview()
                    is TikzMessages.Request.AddLibraries -> JsonPrimitive(addLibraries(request.libraries))
                    is TikzMessages.Request.ExportPicture -> JsonPrimitive(exportPicture(request.format))
                    is TikzMessages.Request.Icons -> IconMessages.answer(services.icons, request.request)
                    is TikzMessages.Request.ApplyChange, is TikzMessages.Request.Refused -> error("handled above")
                }
            }
        }
    }

    // ---- The document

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

    override fun sendOpen() {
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

    override fun emitDocument(source: String) {
        emit("document", buildJsonObject {
            put("source", source)
            put("version", version(source))
            put("context", context?.context ?: "")
        })
    }

    override fun documentChanged(source: String) {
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

    private fun saveSettings(settings: TikzMessages.Settings) {
        if (settings == TikzSettingsStore.load()) return
        TikzSettingsStore.save(settings)
        services.sessions.forEach { if (it.opened) it.emit("settings", TikzMessages.settings(settings)) }
    }

    // ---- Selection

    override fun showsOffset(source: String, offset: Int): Boolean {
        val picture = TikzTex.findPictures(source).getOrNull(figureIndex) ?: return false
        return offset in picture.from..picture.to
    }

    private fun openSource(range: PageRange?) {
        val picture = TikzTex.findPictures(text()).getOrNull(figureIndex)
        val from = range?.from ?: picture?.from
        val to = range?.to ?: picture?.from
        openInSource(from, to)
    }

    // ---- Watching

    override fun preambleFileChanged(unsaved: VirtualFile?) = scheduleContext()

    override fun imageFileChanged() = scheduleGraphics()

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

    override fun JsonObjectBuilder.importedImage(done: TikzImport.Done) {
        put("path", done.path)
        put("asset", TikzMessages.asset(done.asset))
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
                is TikzCompile.Failed -> failedCompile(result.failure)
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
        if (isOwnFile(target)) {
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
        private const val CONTEXT_DELAY_MS = 400
        private const val GRAPHICS_DELAY_MS = 300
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
