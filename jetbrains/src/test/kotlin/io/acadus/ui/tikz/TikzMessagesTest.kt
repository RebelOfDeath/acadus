package io.acadus.ui.tikz

import io.acadus.ui.page.PageRange
import junit.framework.TestCase
import java.awt.Color

class TikzMessagesTest : TestCase() {

    private fun call(method: String, params: String) =
        (TikzMessages.parse("""{"type":"request","id":3,"method":"$method","params":$params}""") as TikzMessages.Message.Call).request

    fun testMessagesThatAreNotTheProtocolAreDropped() {
        listOf(
            "", "nonsense", "[1]", "{}", """{"type":"request","method":"applyChange"}""",
            """{"type":"request","id":"3","method":"x"}""", """{"type":"notify","name":"evaluate"}""",
            """{"type":"notify","name":"figure","payload":{"index":-1}}""",
            """{"type":"notify","name":"setSettings","payload":{"snap":"yes","grid":true,"autoPreview":true}}""",
        ).forEach { assertNull(it, TikzMessages.parse(it)) }
    }

    fun testRequestsAreChecked() {
        val change = call("applyChange", """{"baseVersion":1,"range":{"from":2,"to":4},"text":"a\r\nb","label":" Move\n node "}""")
        assertEquals(TikzMessages.Request.ApplyChange(1, PageRange(2, 4), "a\nb", "Move node"), change)
        listOf(
            call("applyChange", """{"baseVersion":1,"range":{"from":4,"to":2},"text":"","label":"x"}"""),
            call("applyChange", """{"baseVersion":1.5,"range":{"from":0,"to":0},"text":"","label":"x"}"""),
            call("addLibraries", """{"libraries":["fit}\\input{x"]}"""),
            call("exportPicture", """{"format":"exe"}"""),
            call("loadGraphics", """{"names":[1]}"""),
            call("setOnlineIcons", """{"online":"yes"}"""),
            call("changeIconPack", """{"id":"essentials"}"""),
            call("command", """{"id":"ExitApplication"}"""),
        ).forEach { assertTrue(it.toString(), it is TikzMessages.Request.Refused) }
        assertEquals(TikzMessages.Request.RenderPreview, call("renderPreview", "{}"))
    }

    fun testThePageServesOnlyItsOwnFiles() {
        val origin = TikzPage.ORIGIN
        assertEquals("editor.js", TikzPage.resourcePath("$origin/editor.js"))
        assertEquals("engine/chunks/AB12.mjs", TikzPage.resourcePath("$origin/engine/chunks/AB12.mjs?x"))
        listOf(
            "$origin/../plugin.xml", "$origin/engine/../../META-INF/plugin.xml", "$origin/%2e%2e/a.js", "$origin//editor.js",
            "$origin/engine", "$origin/secret.class", "https://example.com/editor.js", "file:///etc/passwd",
            "$origin.example.com/editor.js",
        ).forEach { assertNull(it, TikzPage.resourcePath(it)) }
        assertEquals("text/javascript", TikzPage.mimeType("engine/engine.mjs"))
    }

    fun testThePolicyAllowsNoEvalAndNoInlineScript() {
        val csp = TikzPage.csp("abc")
        assertFalse(csp.replace("'wasm-unsafe-eval'", "").contains("unsafe"))
        assertTrue(csp.startsWith("default-src 'none'"))
        val theme = TikzTheme.Theme(dark = true, highContrast = false, variables = mapOf("--vscode-foreground" to "#fff"))
        val html = TikzPage.html("abc", "<a>.tex", theme, "post(message);")
        assertTrue(html.contains("<title>&lt;a&gt;.tex</title>"))
        assertTrue(html.contains("class=\"vscode-dark\""))
        assertEquals(Regex("<(script|style|link)\\b").findAll(html).count(), Regex("nonce=\"abc\"").findAll(html).count())
    }

    fun testTextFocusOfTheHostScript() {
        val sent = TikzMessages.parse("""{"type":"notify","name":"textFocus","payload":{"field":true}}""")
        assertEquals(TikzMessages.Message.TextFocus(true), sent)
        assertNull(TikzMessages.parse("""{"type":"notify","name":"textFocus","payload":{"field":"yes"}}"""))
        val theme = TikzTheme.Theme(dark = false, highContrast = false, variables = emptyMap())
        assertTrue(TikzPage.html("n", "a", theme, "post(message);").contains("name: 'textFocus'"))
    }

    fun testThemeColorsAsCss() {
        assertEquals("#010203", TikzTheme.css(Color(1, 2, 3)))
        assertEquals("rgba(1, 2, 3, 0.5)", TikzTheme.css(Color(1, 2, 3, 128)))
    }
}
