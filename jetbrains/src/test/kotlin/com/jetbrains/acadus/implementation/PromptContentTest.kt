package com.jetbrains.acadus.implementation

import com.jetbrains.acadus.agents.PromptTemplates
import junit.framework.TestCase

class PromptContentTest : TestCase() {

    private val implement = PromptTemplates.load("implement").text

    fun testImplementPromptStatesTheRules() {
        val t = implement.lowercase()
        for (needle in listOf(
            "only in the current directory", "small steps", "co-authored-by", "never push", "never merge",
            ".acadus/runs/", ".acadus/implementations/", "manuscript", "tests: idea@version", "acadus-exp", "smoke",
            "summary", "deviations", "assumptions_changed", "hard"
        )) assertTrue("the implement prompt lacks '$needle'", needle in t)
        assertTrue("mention of AI in commits is forbidden", "mention of an ai" in t)
    }

    fun testPromptsNameTheirVersionAndKeepPlaceholdersToTheKnownSet() {
        assertEquals(1, PromptTemplates.load("implement").version)
        assertEquals(1, PromptTemplates.load("plan").version)
        val implementNames = Regex("\\{\\{([a-z_]+)}}").findAll(implement).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("plan_id", "idea_ref", "branch", "base_commit", "idea_id", "idea_version"), implementNames)
        val planNames = Regex("\\{\\{([a-z_]+)}}").findAll(PromptTemplates.load("plan").text).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("idea_id", "idea_type", "idea_version", "idea_status", "idea_statement", "grounding", "trajectory", "manifest", "languages"), planNames)
    }

    fun testPromptsFollowTheHouseStyle() {
        for (id in listOf("implement", "plan")) {
            val text = PromptTemplates.load(id).text
            assertFalse("$id has a dash", text.contains('—') || text.contains('–') || text.contains(" -- "))
        }
    }
}
