package com.jetbrains.acadus.engine.kb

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
name = "hax"
url = "https://kb.example.org/kb/hax"
token_env = "ACADUS_PAT_KB_EXAMPLE_ORG"   # exported in ~/.zshrc

[federation]
upstreams_max_mb = 200
""".trimStart()

    fun testEntriesAreReadInFileOrder() {
        val ups = KbUpstreams.parse(toml)

        assertEquals(listOf("lab", "hax"), ups.map { it.name })
        assertEquals("../lab-kb", ups[0].path)
        assertNull(ups[0].url)
        assertEquals("https://kb.example.org/kb/hax", ups[1].url)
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
        assertEquals(listOf("lab", "hax", "commons"), KbUpstreams.parse(updated).map { it.name })
    }

    fun testAddingToAFileWithoutATrailingNewlineOrAnyUpstreams() {
        val updated = KbUpstreams.add("[kb]\nname = \"x\"", KbUpstream("hax", url = "https://kb.example.org/kb/hax"))

        assertEquals("[kb]\nname = \"x\"\n\n[[upstreams]]\nname = \"hax\"\nurl = \"https://kb.example.org/kb/hax\"\n", updated)
        assertEquals("[[upstreams]]\nname = \"hax\"\n", KbUpstreams.add("", KbUpstream("hax")))
    }

    fun testRemovingDropsOnlyThatTable() {
        val updated = KbUpstreams.remove(toml, "lab")

        assertFalse(updated.contains("lab-kb"))
        assertTrue(updated.contains("# the team's knowledge base"))
        assertTrue(updated.contains("# my notes on this knowledge base"))
        assertTrue(updated.contains("[federation]\nupstreams_max_mb = 200"))
        assertEquals(listOf("hax"), KbUpstreams.parse(updated).map { it.name })
        // The tables around the removed one stay one blank line apart.
        assertFalse(updated.contains("\n\n\n"))
    }

    fun testRemovingTheLastTableKeepsTheFilesNewline() {
        val one = KbUpstreams.add("[kb]\nname = \"x\"\n", KbUpstream("hax", url = "https://kb.example.org/kb/hax"))

        val back = KbUpstreams.remove(one, "hax")

        assertEquals("[kb]\nname = \"x\"\n", back)
        assertEquals(toml, KbUpstreams.remove(toml, "missing"))
    }

    fun testNamesFollowAcadusKbsRule() {
        assertTrue(KbUpstreams.isValidName("hax"))
        assertTrue(KbUpstreams.isValidName("u-alice_2"))
        assertFalse(KbUpstreams.isValidName("local"))
        assertFalse(KbUpstreams.isValidName("all"))
        assertFalse(KbUpstreams.isValidName("-hax"))
        assertFalse(KbUpstreams.isValidName("Hax"))
        assertFalse(KbUpstreams.isValidName("a".repeat(41)))
    }

    fun testASlugBecomesAFreeValidName() {
        assertEquals("hax", KbUpstreams.nameFor("hax", emptySet()))
        assertEquals("hax-2", KbUpstreams.nameFor("hax", setOf("hax")))
        assertEquals("hax-3", KbUpstreams.nameFor("hax", setOf("hax", "hax-2")))
        // Reserved layer names get a prefix.
        assertEquals("kb-all", KbUpstreams.nameFor("all", emptySet()))
        assertEquals("kb-local", KbUpstreams.nameFor("local", emptySet()))
    }

    fun testQuotesInValuesAreEscaped() {
        val updated = KbUpstreams.add("", KbUpstream("lab", path = "C:\\kbs\\\"lab\""))

        assertEquals("C:\\kbs\\\"lab\"", KbUpstreams.parse(updated).single().path)
    }
}
