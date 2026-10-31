package com.jetbrains.acadus.implementation

import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.mcp.AcadusToolException
import com.jetbrains.acadus.mcp.ImplementationOps
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

class FeedbackTest : ImplementationTestCase() {

    private val feedback get() = FeedbackService.getInstance(project)

    private fun summary(revised: String = "") = ImplementationSummary(
        "Built it", listOf("Smaller sample"), listOf("Latency matters less"), listOf("The CSV has no header", "The cluster queue is slow"), revised
    )

    fun testDraftsComeFromTheSummaryAndNothingIsFiled() {
        val plan = approvedPlan()
        val drafts = feedback.draft(plan, summary())
        assertEquals(listOf(DraftKind.SUGGEST, DraftKind.SUGGEST, DraftKind.SUGGEST), drafts.map { it.kind })
        assertEquals(listOf("assumption", "question", "question"), drafts.map { it.type })
        assertEquals("Latency matters less", drafts[0].statement)
        assertTrue(drafts[1].rationale, plan.id in drafts[1].rationale)
        assertTrue(kb.proposalCalls().isEmpty())
    }

    fun testARevisedStatementBecomesOneEditWithTheChangesInItsRationale() {
        val drafts = feedback.draft(approvedPlan(), summary(revised = "A sharper statement."))
        val edit = drafts.first()
        assertEquals(DraftKind.EDIT, edit.kind)
        assertEquals("A sharper statement.", edit.statement)
        assertTrue(edit.rationale, "Latency matters less" in edit.rationale && "Smaller sample" in edit.rationale)
        assertEquals(listOf(DraftKind.EDIT, DraftKind.SUGGEST, DraftKind.SUGGEST), drafts.map { it.kind })
    }

    fun testAnEmptySummaryDraftsNothing() {
        assertTrue(feedback.draft(approvedPlan(), ImplementationSummary("Done", emptyList(), emptyList(), emptyList(), "")).isEmpty())
    }

    fun testRunningTheImplementationNeverFiles() {
        impl.implement(approvedPlan().id)
        assertTrue(kb.proposalCalls().toString(), kb.proposalCalls().isEmpty())
    }

    fun testFilingUsesTheKbToolsAndRecordsTheIds() {
        val plan = approvedPlan()
        val outcome = impl.implement(plan.id)
        val drafts = feedback.draft(plan, summary(revised = "A sharper statement.")).map { it.copy(label = it.label + " edited") }

        val ids = ImplementationOps(project).feedbackFile(plan.id, drafts)

        assertEquals(drafts.size, ids.size)
        val calls = kb.proposalCalls().map { Json.parseToJsonElement(it).jsonObject }
        assertEquals(listOf("propose-edit", "suggest", "suggest"), calls.map { it["command"]!!.jsonPrimitive.content })
        fun args(i: Int) = calls[i]["args"]!!.jsonArray.map { it.jsonPrimitive.content }
        // Every value is a `--flag=value`, and the idea id is the edit's positional argument.
        assertEquals(ideaId, args(0).first())
        assertTrue(args(0).toString(), "--statement=A sharper statement." in args(0))
        assertTrue(args(0).toString(), args(0).drop(1).all { it.startsWith("--") && "=" in it })
        assertTrue(args(1).toString(), args(1).any { it.startsWith("--title=") && it.endsWith("edited") })
        assertTrue(args(1).toString(), args(1).all { it.startsWith("--") && "=" in it })

        val record = ImplementationRecord.read(File(outcome.worktree, ".acadus/implementations/${outcome.record.id}.json"))!!
        assertEquals(ids, record.suggestions)
        assertValidRecord(File(outcome.worktree, ".acadus/implementations/${outcome.record.id}.json"))
        val committed = git().showFile("acadus/${plan.id}", ".acadus/implementations/${outcome.record.id}.json")!!
        assertTrue(committed, ids.first() in committed)
        // The record's earlier fields are kept, and state is still the final one.
        assertEquals(outcome.record.copy(suggestions = ids), record)
    }

    fun testADuplicateTheKbDroppedHasNoIdAndIsNotRecorded() {
        val plan = approvedPlan()
        impl.implement(plan.id)
        val drafts = feedback.draft(plan, summary())
        val ids = feedback.file(listOf(drafts[0].copy(statement = "DUP statement"), drafts[1])).map { it.id }
        assertEquals(1, ids.size)
    }

    fun testWhenAcadusKbDoesNotKnowWhoIsActingTheProjectsGitEmailIsPassed() {
        val plan = approvedPlan()
        val d = feedback.draft(plan, summary()).first().copy(statement = "NOUSER statement")
        val ids = feedback.file(listOf(d)).map { it.id }
        assertEquals(1, ids.size)
        val calls = kb.proposalCalls().map { Json.parseToJsonElement(it).jsonObject["args"]!!.jsonArray.map { a -> a.jsonPrimitive.content } }
        assertEquals(2, calls.size)
        assertTrue(calls[0].none { it.startsWith("--user") })
        assertTrue(calls[1].toString(), "--user=test@example.org" in calls[1])
    }

    fun testAFailingFilingNamesTheProposal() {
        val plan = approvedPlan()
        val d = feedback.draft(plan, summary()).first().copy(label = "BROKEN one")
        try {
            feedback.file(listOf(d))
            fail("expected a failure")
        } catch (e: KnowledgeBaseException) {
            assertTrue(e.message, "BROKEN one" in e.message!! && "later version" in e.message!!)
        }
    }

    fun testToolPreviewNeedsASummaryAndFilesNothing() {
        val plan = approvedPlan()
        try {
            ImplementationOps(project).feedbackPreview(plan.id)
            fail("expected an error")
        } catch (e: AcadusToolException) {
            assertTrue(e.message, "no implementation summary" in e.message!!)
        }
        impl.implement(plan.id)
        val drafts = ImplementationOps(project).feedbackPreview(plan.id)
        assertEquals(2, drafts.size)
        assertTrue(kb.proposalCalls().isEmpty())
    }

    fun testApproveTool() {
        val ops = ImplementationOps(project)
        val draft = approvedPlan(commit = false).copy(status = PlanStatus.DRAFT)
        plans.write(draft)
        val details = ops.approveDetails(draft.id)
        assertTrue(details, draft.id in details && "approving" in details.lowercase())
        assertEquals("draft", plans.load(draft.id).status.wire)
        assertEquals("approved", ops.approve(draft.id).status)
    }

    fun testListPlansAndMarkImplemented() {
        val ops = ImplementationOps(project)
        val plan = approvedPlan()
        assertEquals(listOf(plan.id), ops.listPlans("approved").plans.map { it.id })
        assertTrue(ops.listPlans("draft").plans.isEmpty())
        try { ops.listPlans("bogus"); fail("expected an error") } catch (_: AcadusToolException) {}
        impl.implement(plan.id)
        try { ops.markImplemented(plan.id, false); fail("expected a refusal") } catch (e: AcadusToolException) { assertTrue(e.message, "not merged" in e.message!!) }
        val review = ops.review(plan.id)
        assertFalse(review.merged)
        assertTrue(review.changedFiles.toString(), "scripts/probe.py" in review.changedFiles)
        assertEquals("implemented", ops.markImplemented(plan.id, true).status)
    }
}
