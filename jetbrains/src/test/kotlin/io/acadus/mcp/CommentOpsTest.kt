package io.acadus.mcp

import io.acadus.engine.comments.CommentTestCase

class CommentOpsTest : CommentTestCase() {

    private val ops get() = CommentOps(project)

    fun testAnAgentStartsRepliesAndReads() {
        val started = ops.start("paper/main.tex", "beats the baseline", "Which @run:abc123?", null)
        assertEquals(2, started.line)
        assertFalse(started.textRemoved)
        assertTrue(started.messages.single().agent)
        assertEquals("Ada Lovelace", started.messages.single().author)

        comments.resolve(started.id)
        assertTrue(ops.list("", "", includeResolved = false).threads.isEmpty())
        assertEquals("resolved", ops.list("paper/main.tex", "", includeResolved = true).threads.single().status)
        assertEquals("resolved", ops.list("", started.id, includeResolved = false).threads.single().status)

        // The reply of an agent that had seen the resolve leaves the thread resolved.
        val replied = ops.reply(started.id, "Run abc123.")
        assertEquals("resolved", replied.status)
        assertEquals(listOf(true, true), replied.messages.map { it.agent })
    }

    fun testFailuresAreToolErrors() {
        assertEquals(
            "paper/main.tex does not contain that text. Pass it as the file has it.",
            expectFailure { ops.start("paper/main.tex", "absent", "x", null) }
        )
        assertEquals("No comment thread has the id 'nope'.", expectFailure { ops.reply("nope", "x") })
    }

    private fun expectFailure(block: () -> Unit): String? = try {
        block()
        null
    } catch (e: AcadusToolException) {
        e.message
    }
}
