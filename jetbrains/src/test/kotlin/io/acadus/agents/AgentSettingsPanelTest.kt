package io.acadus.agents

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.util.ui.UIUtil
import io.acadus.settings.AcadusConfigurable
import io.acadus.settings.AcadusSettings
import javax.swing.JButton
import javax.swing.JComboBox
import javax.swing.JTextField

/** The Agents group of Settings > Tools > Acadus, built the way the IDE builds it. */
class AgentSettingsPanelTest : BasePlatformTestCase() {

    private var savedRoles = mutableListOf<io.acadus.settings.AgentRoleEntry>()
    private var savedDefault = ""
    private var savedCodex = ""

    override fun setUp() {
        super.setUp()
        val state = AcadusSettings.getInstance().state
        savedRoles = state.agentRoles
        savedDefault = state.agentDefaultEngine
        savedCodex = state.codexExecutablePath
    }

    override fun tearDown() {
        try {
            val state = AcadusSettings.getInstance().state
            state.agentRoles = savedRoles
            state.agentDefaultEngine = savedDefault
            state.codexExecutablePath = savedCodex
        } finally {
            super.tearDown()
        }
    }

    private fun comboItems(combo: JComboBox<*>): List<Any?> = (0 until combo.itemCount).map { combo.getItemAt(it) }

    fun testEnginePickersListTheInstalledEnginesAndEachEngineHasACheckButton() {
        val panel = AcadusConfigurable(project).createComponent()
        val ids = AgentEngines.ids()
        assertTrue(ids.containsAll(listOf("claude-cli", "openai-compatible", "codex-cli")))

        val combos = UIUtil.findComponentsOfType(panel, JComboBox::class.java)
        val engineCombos = combos.filter { c -> comboItems(c).containsAll(ids) }
        // One for the default engine and one per role.
        assertEquals(1 + AgentRole.ALL.size, engineCombos.size)
        val roleCombo = engineCombos.first { null in comboItems(it) }
        assertEquals("a role starts on the default", null, roleCombo.selectedItem)

        val checks = UIUtil.findComponentsOfType(panel, JButton::class.java).filter { it.text == "Check" }
        // One per engine, and the LaTeX engine's.
        assertEquals(ids.size + 1, checks.size)
    }

    fun testASavedEngineThatIsNotInstalledStaysSelectable() {
        AcadusSettings.getInstance().state.agentDefaultEngine = "retired-engine"
        val panel = AcadusConfigurable(project).createComponent()
        val defaultCombo = UIUtil.findComponentsOfType(panel, JComboBox::class.java).first { "retired-engine" in comboItems(it) }
        assertEquals("retired-engine", defaultCombo.selectedItem)
    }

    fun testExecutablePathsOfTheCliEnginesAreFields() {
        AcadusSettings.getInstance().state.codexExecutablePath = "/opt/codex/bin/codex"
        val panel = AcadusConfigurable(project).createComponent()
        val texts = UIUtil.findComponentsOfType(panel, JTextField::class.java).map { it.text }
        assertTrue(texts.toString(), "/opt/codex/bin/codex" in texts)
        assertTrue(texts.toString(), AcadusSettings.getInstance().state.claudeCliExecutablePath in texts)
    }
}
