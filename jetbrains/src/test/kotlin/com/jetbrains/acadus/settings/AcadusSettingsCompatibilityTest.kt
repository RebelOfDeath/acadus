package com.jetbrains.acadus.settings

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.util.xmlb.XmlSerializer
import org.jdom.input.SAXBuilder
import java.io.StringReader

/** Settings saved by an earlier version still load. */
class AcadusSettingsCompatibilityTest : BasePlatformTestCase() {

    fun testOptionsThatNoLongerExistAreIgnoredOnLoad() {
        val xml = """
            <component name="AcadusSettings">
              <option name="manuscriptRoot" value="manuscript/" />
              <option name="arsMode" value="LOCAL_SCRIPTS" />
              <option name="arsExecutablePath" value="/usr/local/bin/claude" />
              <option name="arsCheckoutPath" value="/tmp/ars" />
              <option name="latexEngine" value="XELATEX" />
            </component>
        """.trimIndent()
        val element = SAXBuilder().build(StringReader(xml)).rootElement

        val state = XmlSerializer.deserialize(element, AcadusSettings.State::class.java)

        assertEquals("manuscript/", state.manuscriptRoot)
        assertEquals(LaTeXEngine.XELATEX, state.latexEngine)
    }
}
