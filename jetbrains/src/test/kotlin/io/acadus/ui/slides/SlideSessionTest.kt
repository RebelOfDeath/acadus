package io.acadus.ui.slides

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.newvfs.impl.VfsRootAccess
import com.intellij.testFramework.PlatformTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.engine.AcadusEvents
import io.acadus.engine.slides.SlideValue
import io.acadus.engine.tikz.TestTikzWorkspace
import io.acadus.engine.tikz.TikzIconService
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzProcessResult
import io.acadus.ui.tikz.TikzServices
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executor
import javax.imageio.ImageIO

class SlideSessionTest : BasePlatformTestCase() {

    private val source = """\documentclass{beamer}
\usetheme{Madrid}
\begin{document}
\begin{frame}{One}
  \input{plot.tikz}
\end{frame}
\begin{frame}{Two}
\end{frame}
\end{document}
"""

    private lateinit var workspace: TestTikzWorkspace
    private lateinit var home: Path
    private lateinit var services: SlideServices
    private lateinit var session: SlideSession
    private var values = listOf(SlideValue("acc", "91.2", stale = false))
    private val sent = CopyOnWriteArrayList<JsonObject>()
    private val errors = mutableListOf<String>()
    private val browsed = mutableListOf<Path>()
    private val diagrams = mutableListOf<Int>()
    private var target: Path? = null

    private val ui = object : SlideHostUi {
        override fun pickImages(folder: Path) = emptyList<Path>()
        override fun chooseExportTarget(folder: Path, name: String, extension: String): Path? = target
        override fun askTemplate(suggested: String) = SlideHostUi.TemplateName("My deck", inProject = true)
        override fun chooseTemplateSource(): Path? = null
        override fun browse(file: Path) = browsed.add(file)
        override fun editDiagram(file: VirtualFile, figureIndex: Int) {
            diagrams.add(figureIndex)
        }
        override fun error(message: String) {
            errors.add(message)
        }
        override fun openSource(file: VirtualFile, from: Int?, to: Int?) {}
        override fun history(redo: Boolean) {}
        override fun close() {}
        override fun isUserEditor(editor: Editor) = false
    }

    override fun setUp() {
        super.setUp()
        workspace = TestTikzWorkspace()
        VfsRootAccess.allowRootAccess(testRootDisposable, workspace.root.toString())
        home = Files.createTempDirectory("home-").toRealPath()
        val icons = TikzIconService(workspace.root.resolve("icons")) { url, _ ->
            if ("/search?" in url) """{"icons":["lucide:mail"]}"""
            else """{"icons":{"mail":{"body":"<path d='M0 0h1'/>"}},"width":24,"height":24}"""
        }
        services = SlideServices(TikzServices(workspace, icons), { values }, workspace.cacheDir, home)
        myFixture.configureByText("talk.tex", source)
        session = SlideSession(
            project, myFixture.file.virtualFile, myFixture.editor.document, 1, services, ui,
            send = { sent.add(it) }, background = Executor { it.run() }, onEdt = {
                val application = ApplicationManager.getApplication()
                if (application.isDispatchThread) it.run() else application.invokeLater(it)
            },
        )
        Disposer.register(testRootDisposable, session)
    }

    override fun tearDown() {
        try {
            services.compile.dispose()
            workspace.delete()
            TikzIo.deleteRecursively(home)
        } finally {
            super.tearDown()
        }
    }

    private val text get() = myFixture.editor.document.text

    private fun notify(name: String, payload: String = "null") =
        session.receive("""{"type":"notify","name":"$name","payload":$payload}""")

    private fun response(method: String, params: JsonObject): JsonObject {
        session.receive("""{"type":"request","id":1,"method":"$method","params":$params}""")
        return sent.last { it["type"]?.jsonPrimitive?.content == "response" }
    }

    private fun ask(method: String, vararg params: Pair<String, String>): JsonElement =
        response(method, JsonObject(params.associate { (name, value) -> name to JsonPrimitive(value) }))["result"]!!

    private fun events(name: String) = sent.filter { it["name"]?.jsonPrimitive?.content == name }

    private fun last(event: String): JsonObject = events(event).last()["payload"]!!.jsonObject

    private fun waitFor(what: String, condition: () -> Boolean) = PlatformTestUtil.waitWithEventsDispatching(what, condition, 10)

    private fun apply(version: Int, vararg changes: Triple<Int, Int, String>): JsonObject {
        val listed = changes.joinToString(",") { (from, to, text) -> """{"range":{"from":$from,"to":$to},"text":"$text"}""" }
        session.receive(
            """{"type":"request","id":1,"method":"applyChanges","params":{"baseVersion":$version,"changes":[$listed],"label":"Edit"}}""",
        )
        return sent.last { it["type"]?.jsonPrimitive?.content == "response" }["result"]!!.jsonObject
    }

    private fun png(width: Int, height: Int): ByteArray =
        ByteArrayOutputStream().also { ImageIO.write(BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "png", it) }.toByteArray()

    fun testIconsAreSearchedOnlineOnlyOnceThatIsOn() {
        fun icons(method: String, params: String) = response(method, Json.parseToJsonElement(params).jsonObject)["result"]!!.jsonObject
        assertFalse(icons("iconStatus", "{}")["online"]!!.jsonPrimitive.boolean)
        assertTrue(icons("searchIcons", """{"query":"mail"}""")["icons"]!!.jsonArray.isEmpty())
        assertTrue(icons("setOnlineIcons", """{"online":true}""")["online"]!!.jsonPrimitive.boolean)
        val icon = icons("searchIcons", """{"query":"mail"}""")["icons"]!!.jsonArray.single().jsonObject
        assertEquals("lucide:mail", icon["id"]!!.jsonPrimitive.content)
        assertNull(response("changeIconPack", Json.parseToJsonElement("""{"id":"essentials"}""").jsonObject)["result"])
    }

    fun testOpenSendsTheDeckItsValuesAndTheSlide() {
        notify("ready")
        val open = last("open")
        assertEquals(source, open["source"]!!.jsonPrimitive.content)
        assertEquals("talk.tex", open["title"]!!.jsonPrimitive.content)
        assertEquals("", open["preamble"]!!.jsonPrimitive.content)
        assertEquals(1, open["slide"]!!.jsonPrimitive.int)
        assertTrue(open["editable"]!!.jsonPrimitive.boolean)
        val value = open["values"]!!.jsonArray.single().jsonObject
        assertEquals("91.2", value["value"]!!.jsonPrimitive.content)
        assertFalse(value["stale"]!!.jsonPrimitive.boolean)
        assertEquals(setOf("snap", "grid", "notes"), open["settings"]!!.jsonObject.keys)
    }

    fun testSeveralChangesAreOneEditAndOverlapsAreRefused() {
        notify("ready")
        val one = source.indexOf("One")
        val two = source.indexOf("Two")
        val done = apply(1, Triple(two, two + 3, "Second"), Triple(one, one + 3, "First"))
        assertTrue(done["ok"]!!.jsonPrimitive.boolean)
        assertEquals(source.replace("One", "First").replace("Two", "Second"), text)
        assertEquals(text, last("document")["source"]!!.jsonPrimitive.content)
        assertTrue("an old version", apply(1, Triple(0, 0, "x"))["stale"]!!.jsonPrimitive.boolean)
        assertFalse(apply(2, Triple(0, 5, "x"), Triple(3, 8, "y"))["ok"]!!.jsonPrimitive.boolean)
    }

    fun testValuesAreSentAgainOnlyWhenTheyChange() {
        notify("ready")
        val events = project.messageBus.syncPublisher(AcadusEvents.TOPIC)
        values = listOf(SlideValue("acc", "91.2", stale = true))
        events.stalenessChanged(emptyList())
        waitFor("the values") { events("values").isNotEmpty() }
        assertTrue(last("values")["values"]!!.jsonArray.single().jsonObject["stale"]!!.jsonPrimitive.boolean)
        session.refreshValues()
        assertEquals(1, events("values").size)
        values = listOf(SlideValue("acc", "93.0", stale = false))
        events.propagationCompleted()
        waitFor("the new values") { events("values").size == 2 }
    }

    fun testAnInputEditedElsewhereIsSavedSoThatTexSeesIt() {
        fun file(name: String) = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(workspace.write(name, "old"))!!
        val input = file("plot.tikz")
        val other = file("other.tikz")
        notify("ready")
        val documents = FileDocumentManager.getInstance()
        val document = documents.getDocument(input)!!
        val unrelated = documents.getDocument(other)!!
        WriteCommandAction.runWriteCommandAction(project) {
            unrelated.setText("new")
            document.setText("new")
        }
        assertTrue(documents.isDocumentUnsaved(document))
        waitFor("the save") { !documents.isDocumentUnsaved(document) }
        assertTrue("a file the deck does not name is left alone", documents.isDocumentUnsaved(unrelated))
        assertEquals("new", Files.readString(workspace.root.resolve("plot.tikz")))
        waitFor("the page is told") { events("filesChanged").isNotEmpty() }
    }

    fun testImagesAreReadAndImportedInCentimetres() {
        workspace.write("figures/a.png", png(10, 5))
        workspace.write("figures/b.pdf", "%PDF-1.4")
        val read = ask("readImage", "name" to "figures/a.png").jsonObject
        assertEquals("png", read["type"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, ask("readImage", "name" to "figures/b.pdf"))
        assertEquals(JsonNull, ask("readImage", "name" to "missing"))
        val imported = ask("importImage", "name" to "new.png", "dataBase64" to Base64.getEncoder().encodeToString(png(40, 20))).jsonObject
        val image = (imported["image"] ?: imported).jsonObject
        assertEquals(2.0, image["widthCm"]!!.jsonPrimitive.double / image["heightCm"]!!.jsonPrimitive.double, 0.01)
    }

    fun testAnExportIsWrittenWhereThePersonSaysAndNeverOverTheDeck() {
        val data = Base64.getEncoder().encodeToString("file".toByteArray())
        val params = arrayOf("suggestedName" to "talk", "extension" to "pptx", "dataBase64" to data)
        assertFalse(ask("saveFile", *params).jsonPrimitive.boolean)
        target = workspace.root.resolve("talk.pptx")
        assertTrue(ask("saveFile", *params).jsonPrimitive.boolean)
        assertEquals("file", Files.readString(target!!))
        val plain = workspace.write("plain.txt", "")
        assertEquals("others may read it", Files.getPosixFilePermissions(plain), Files.getPosixFilePermissions(target!!))
        val broken = response("saveFile", JsonObject(mapOf("suggestedName" to JsonPrimitive("a"), "extension" to JsonPrimitive("pdf"), "dataBase64" to JsonPrimitive("*"))))
        assertNull(broken["result"])
    }

    fun testPresentWritesOnePageForEachDeckAndOpensIt() {
        assertTrue(ask("present", "html" to "<p>1</p>").jsonPrimitive.boolean)
        assertTrue(ask("present", "html" to "<p>2</p>").jsonPrimitive.boolean)
        assertEquals(1, browsed.toSet().size)
        assertEquals("<p>2</p>", Files.readString(browsed.last()))
        assertTrue(browsed.last().startsWith(workspace.cacheDir))
    }

    fun testATemplateChangesTheThemeInOneEdit() {
        workspace.program = { argv, _, _ -> TikzProcessResult(0, argv.drop(1).joinToString("") { "/tex/$it\n" }) }
        assertTrue(ask("listTemplates").jsonArray.size >= 10)
        val done = ask("applyTemplate", "id" to "berlin").jsonObject
        assertTrue(done.toString(), done["ok"]!!.jsonPrimitive.boolean)
        assertTrue(text, "Berlin" in text && "Madrid" !in text && "\\begin{frame}{Two}" in text)
        assertEquals(emptyList<String>(), errors)
        val refused = ask("applyTemplate", "id" to "../x").jsonObject
        assertFalse(refused["ok"]!!.jsonPrimitive.boolean)
        assertEquals(JsonNull, ask("addTemplate"))
    }

    fun testTheHostRemembersTheSlideAndOpensDiagrams() {
        notify("selection", """{"slide":0,"ranges":[]}""")
        assertEquals(0, session.slide)
        assertEquals(0, services.shown[myFixture.file.virtualFile.url])
        notify("editDiagram", """{"figureIndex":2}""")
        assertEquals(listOf(2), diagrams)
        notify("ready")
        session.show(source.length)
        assertEquals(1, session.slide)
        assertEquals(source.length, last("sourceSelection")["range"]!!.jsonObject["from"]!!.jsonPrimitive.int)
    }

    fun testACompileWithoutTexSaysWhy() {
        notify("ready")
        session.receive(
            """{"type":"request","id":1,"method":"compile","params":{"source":{"preamble":"\\documentclass{beamer}","body":"\\begin{document}\\end{document}"},"scope":"slide"}}""",
        )
        val result = sent.last { it["type"]?.jsonPrimitive?.content == "response" }["result"]!!.jsonObject
        assertFalse(result["ok"]!!.jsonPrimitive.boolean)
        assertEquals("no-tex", result["kind"]!!.jsonPrimitive.content)
    }

    fun testTextOfAPersonIsLatexInANewDeck() {
        assertEquals("50\\% \\& \\textbackslash{}x\\_1", NewPresentation.latex("50% & \\x_1"))
        assertEquals("my talk", NewPresentation.stem(" my talk.tex "))
        assertNull(NewPresentation.stem("../x"))
        assertNull(NewPresentation.stem(""))
    }
}
