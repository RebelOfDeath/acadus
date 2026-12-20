package io.acadus.engine.kb

import junit.framework.TestCase

class KbUpstreamsTest : TestCase() {

    private val toml = """
# my notes on this knowledge base
[kb]
name = "Personal"

[provider]
kind = "claude-cli"   # the default

[[upstreams]]
name = "lab"
path = "../lab-kb"

# the team's knowledge base
[[upstreams]]
name = "hall"
url = "https://kb.example.org/kb/hall"
token_env = "ACADUS_PAT_KB_EXAMPLE_ORG"   # exported in ~/.zshrc

[federation]
upstreams_max_mb = 200
""".trimStart()

    fun testEntriesAreReadInFileOrder() {
        val ups = KbUpstreams.parse(toml)

        assertEquals(listOf("lab", "hall"), ups.map { it.name })
        assertEquals("../lab-kb", ups[0].path)
        assertNull(ups[0].url)
        assertEquals("https://kb.example.org/kb/hall", ups[1].url)
        assertEquals("ACADUS_PAT_KB_EXAMPLE_ORG", ups[1].tokenEnv)
    }

    fun testAKnowledgeBaseWithoutUpstreamsHasNone() {
        assertEquals(emptyList<KbUpstream>(), KbUpstreams.parse("[kb]\nname = \"x\"\n"))
        assertEquals(emptyList<KbUpstream>(), KbUpstreams.parse(""))
    }

    fun testAddingAppendsATableAndLeavesEverythingElseAlone() {
        val updated = KbUpstreams.add(toml, KbUpstream("commons", url = "https://kb.example.org/kb/research-commons", tokenEnv = "ACADUS_PAT_KB_EXAMPLE_ORG"))

        assertTrue(updated.startsWith(toml))
        assertEquals(
            "\n[[upstreams]]\nname = \"commons\"\nurl = \"https://kb.example.org/kb/research-commons\"\ntoken_env = \"ACADUS_PAT_KB_EXAMPLE_ORG\"\n",
            updated.removePrefix(toml)
        )
        assertEquals(listOf("lab", "hall", "commons"), KbUpstreams.parse(updated).map { it.name })
    }

    fun testAddingToAFileWithoutATrailingNewlineOrAnyUpstreams() {
        val updated = KbUpstreams.add("[kb]\nname = \"x\"", KbUpstream("hall", url = "https://kb.example.org/kb/hall"))

        assertEquals("[kb]\nname = \"x\"\n\n[[upstreams]]\nname = \"hall\"\nurl = \"https://kb.example.org/kb/hall\"\n", updated)
        assertEquals("[[upstreams]]\nname = \"hall\"\n", KbUpstreams.add("", KbUpstream("hall")))
    }

    fun testRemovingDropsOnlyThatTable() {
        val updated = KbUpstreams.remove(toml, "lab")

        assertFalse(updated.contains("lab-kb"))
        assertTrue(updated.contains("# the team's knowledge base"))
        assertTrue(updated.contains("# my notes on this knowledge base"))
        assertTrue(updated.contains("[federation]\nupstreams_max_mb = 200"))
        assertEquals(listOf("hall"), KbUpstreams.parse(updated).map { it.name })
        // The tables around the removed one stay one blank line apart.
        assertFalse(updated.contains("\n\n\n"))
    }

    fun testRemovingTheLastTableKeepsTheFilesNewline() {
        val one = KbUpstreams.add("[kb]\nname = \"x\"\n", KbUpstream("hall", url = "https://kb.example.org/kb/hall"))

        val back = KbUpstreams.remove(one, "hall")

        assertEquals("[kb]\nname = \"x\"\n", back)
        assertEquals(toml, KbUpstreams.remove(toml, "missing"))
    }

    fun testNamesFollowAcadusKbsRule() {
        assertTrue(KbUpstreams.isValidName("hall"))
        assertTrue(KbUpstreams.isValidName("u-alice_2"))
        assertFalse(KbUpstreams.isValidName("local"))
        assertFalse(KbUpstreams.isValidName("all"))
        assertFalse(KbUpstreams.isValidName("-hall"))
        assertFalse(KbUpstreams.isValidName("Hall"))
        assertFalse(KbUpstreams.isValidName("a".repeat(41)))
    }

    fun testASlugBecomesAFreeValidName() {
        assertEquals("hall", KbUpstreams.nameFor("hall", emptySet()))
        assertEquals("hall-2", KbUpstreams.nameFor("hall", setOf("hall")))
        assertEquals("hall-3", KbUpstreams.nameFor("hall", setOf("hall", "hall-2")))
        // Reserved layer names get a prefix.
        assertEquals("kb-all", KbUpstreams.nameFor("all", emptySet()))
        assertEquals("kb-local", KbUpstreams.nameFor("local", emptySet()))
    }

    fun testQuotesInValuesAreEscaped() {
        val updated = KbUpstreams.add("", KbUpstream("lab", path = "C:\\kbs\\\"lab\""))

        assertEquals("C:\\kbs\\\"lab\"", KbUpstreams.parse(updated).single().path)
    }
}
