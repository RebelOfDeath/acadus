package io.acadus.ui.slides

import io.acadus.engine.slides.MarkedSource
import io.acadus.engine.slides.SlideScope
import io.acadus.ui.page.PageRange
import io.acadus.ui.slides.SlideMessages.Request
import junit.framework.TestCase

class SlideMessagesTest : TestCase() {

    private fun call(method: String, params: String) =
        (SlideMessages.parse("""{"type":"request","id":3,"method":"$method","params":$params}""") as SlideMessages.Message.Call).request

    private fun notify(name: String, payload: String) = SlideMessages.parse("""{"type":"notify","name":"$name","payload":$payload}""")

    fun testMessagesThatAreNotTheProtocolAreDropped() {
        listOf("", "nonsense", "[1]", "{}", """{"type":"request","method":"compile"}""").forEach { assertNull(it, SlideMessages.parse(it)) }
        assertNull(notify("evaluate", "{}"))
        assertNull(notify("selection", """{"slide":-1,"ranges":[]}"""))
        assertNull(notify("editDiagram", """{"figureIndex":"0"}"""))
        assertNull(notify("setSettings", """{"snap":true,"grid":false}"""))
    }

    fun testRequestsAreChecked() {
        assertEquals(
            Request.ApplyChanges(1, listOf(SlideMessages.Change(PageRange(2, 4), "a\nb")), "Move box"),
            call("applyChanges", """{"baseVersion":1,"changes":[{"range":{"from":2,"to":4},"text":"a\r\nb"}],"label":" Move\n box "}"""),
        )
        assertEquals(
            Request.Compile(MarkedSource("p", "b"), SlideScope.LAYER),
            call("compile", """{"source":{"preamble":"p","body":"b"},"scope":"layer"}"""),
        )
        val layer = call("compile", """{"source":{"preamble":"p","body":"b"},"scope":"layer","lane":"theme"}""") as Request.Compile
        assertEquals("theme", layer.lane)
        assertEquals(Request.ReadImage("figures/a.png"), call("readImage", """{"name":"figures/a.png"}"""))
        listOf(
            call("applyChanges", """{"baseVersion":1,"changes":[{"range":{"from":4,"to":2},"text":""}],"label":"x"}"""),
            call("applyChanges", """{"baseVersion":1,"changes":[{"range":{"from":0,"to":0}}],"label":"x"}"""),
            call("applyChanges", """{"baseVersion":1,"changes":"all","label":"x"}"""),
            call("compile", """{"source":{"preamble":"p","body":"b"},"scope":"../x"}"""),
            call("compile", """{"source":"p","scope":"deck"}"""),
            call("importUris", """{"uris":[1]}"""),
            call("saveFile", """{"suggestedName":"a","extension":"exe","dataBase64":""}"""),
            call("present", """{"html":1}"""),
            call("evaluate", "{}"),
        ).forEach { assertTrue(it.toString(), it is Request.Refused) }
    }

    fun testAFileNameOfThePageIsAPlainName() {
        fun name(suggested: String, extension: String = "pptx") =
            (call("saveFile", """{"suggestedName":"$suggested","extension":"$extension","dataBase64":""}""") as Request.SaveFile).suggestedName
        assertEquals("talk.pptx", name("talk"))
        assertEquals("talk.pptx", name("talk.PPTX"))
        assertEquals("talk.tex.pdf", name("talk.tex", "pdf"))
        assertEquals("passwd.pptx", name("../../etc/passwd"))
        assertEquals("evil.pptx", name("..\\\\..\\\\evil"))
        assertEquals("slides.pptx", name("..."))
    }

    fun testAnExportIsOneLineOfTheLog() {
        val report = notify("exported", """{"report":{"slides":3,"pictures":[{},{}],"warnings":["Notes were cut."]}}""")
        assertEquals(SlideMessages.Message.Exported("3 slides exported to PowerPoint, 2 parts as pictures, 1 warnings."), report)
    }

    fun testThePageMayStartItsPdfWorkerAndNothingMore() {
        val csp = SlidesPage.csp("abc")
        assertTrue(csp, "worker-src blob:" in csp)
        assertFalse(csp.replace("'wasm-unsafe-eval'", "").contains("unsafe"))
        assertEquals("application/wasm", SlidesPage.mimeType("wasm/openjpeg.wasm"))
        assertFalse(SlidesPage.origin == io.acadus.ui.tikz.TikzPage.origin)
    }
}
