package io.acadus.engine.comments

import java.io.File

class CommentServiceTest : CommentTestCase() {

    private fun assertRefused(part: String, block: () -> Unit) {
        try {
            block()
            fail("expected '$part'")
        } catch (e: CommentException) {
            assertTrue(e.message, part in e.message.orEmpty())
        }
    }

    fun testOneFileForEachEventWithTheGitNameAndNoEmailAddress() {
        val thread = start()
        assertEquals(2, thread.place!!.line)
        val first = commentFiles().associateWith { it.readText() }
        assertEquals(listOf("${thread.thread.id}.json"), first.keys.map { it.name })

        comments.reply(thread.thread.id, " Two points. ", agent = true)
        comments.resolve(thread.thread.id)
        assertEquals(3, commentFiles().size)
        for (file in commentFiles()) {
            val content = file.readText()
            assertFalse(content, "example.org" in content)
            assertTrue(content, "\"format\": \"acadus-comment/1\"" in content)
            first[file]?.let { assertEquals(it, content) }
        }
        val read = comments.thread(thread.thread.id)
        assertEquals("resolved", read.thread.status)
        assertEquals(listOf("Ada Lovelace" to false, "Ada Lovelace" to true), read.thread.messages.map { it.author.name to it.author.agent })
        assertEquals("Two points.", read.thread.messages[1].text)
    }

    fun testEditDeleteResolveAndReopen() {
        val id = start().thread.id
        comments.edit(id, id, "By how many points?")
        comments.resolve(id)
        val reopened = comments.reopen(id).thread
        assertEquals("open", reopened.status)
        assertEquals("By how many points?", reopened.messages.single().text)
        assertEquals(listOf("By how much?", "By how many points?"), reopened.messages.single().history.map { it.text })
        assertTrue(comments.remove(id, id).thread.deleted)
        assertTrue(comments.list().threads.isEmpty())
    }

    fun testPeopleChangeOnlyTheirOwnMessages() {
        val id = start().thread.id
        git("config", "user.name", "Ben")
        assertRefused("Only Ada Lovelace can change that message.") { comments.edit(id, id, "x") }
        assertRefused("Only Ada Lovelace") { comments.remove(id, id) }
        assertRefused("not in the thread") { comments.edit(id, "nothing", "x") }
    }

    fun testTheTextIsFollowedThroughARewriteAndSaidToBeRemoved() {
        val id = start().thread.id
        tex.writeText("New intro.\n\n" + TEX.replace("beats the", "beats\r\nthe"))
        assertEquals(4, comments.thread(id).place!!.line)
        tex.writeText(TEX.replace("beats", "matches"))
        val edited = comments.thread(id)
        assertEquals("matches", edited.place!!.current)
        assertEquals("beats", edited.thread.anchor.quote)
        // Nothing is written for it.
        assertEquals(1, commentFiles().size)
        tex.writeText(TEX.replace(" beats", ""))
        assertEquals("gone", comments.thread(id).lost)
        tex.delete()
        assertEquals("no file", comments.list().threads.single().lost)
    }

    fun testAQuoteThatIsThereTwiceNeedsItsNumber() {
        assertRefused("paper/main.tex has that text 2 times") { comments.startAtQuote("paper/main.tex", "model", null, "x") }
        assertRefused("does not contain that text") { comments.startAtQuote("paper/main.tex", "absent", null, "x") }
        val thread = comments.startAtQuote("paper/main.tex", "model", 2, "x", agent = true)
        assertEquals(2, thread.place!!.line)
        assertRefused("Comments belong to a .tex file") { comments.start("../main.tex", 0, 1, "x") }
        assertRefused("Select the text") { comments.start("paper/main.tex", 2, 2, "x") }
        assertRefused("No comment thread") { comments.reply("../x", "y") }
    }

    fun testUnreadableFilesAreKeptAndReported() {
        val id = start().thread.id
        val dir = File(baseDir, "${CommentFormat.DIR}/$id")
        File(dir, "z-newer.json").writeText("""{"format":"acadus-comment/2"}""")
        File(dir, "z-broken.json").writeText("<<<<<<< HEAD")
        File(dir, "z-large.json").writeText(" ".repeat(70_000))
        File(dir, ".z.tmp").writeText("half written")

        val list = comments.list()

        assertEquals(listOf(id), list.threads.map { it.thread.id })
        assertEquals(
            listOf(
                "z-broken.json: cannot be read as JSON",
                "z-large.json: is too large",
                "z-newer.json: has the format acadus-comment/2, which this version of Acadus does not know"
            ),
            list.problems.map { "${it.file.substringAfterLast('/')}: ${it.reason}" }
        )
        comments.reply(id, "still works")
        assertEquals(6, dir.list()!!.size)
    }
}
