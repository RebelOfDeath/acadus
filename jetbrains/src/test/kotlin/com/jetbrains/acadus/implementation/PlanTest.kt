package com.jetbrains.acadus.implementation

import com.jetbrains.acadus.agents.AgentResult
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.PermissionProfile
import java.io.File

class PlanTest : ImplementationTestCase() {

    private val planJson = """{"title":"Trust calibration probe","brief":"Build a probe that compares calibration with and without uncertainty.","approach":"1. Add scripts/probe.py.\n2. Declare the producer.","acceptance_criteria":["The probe writes out/m.json"],"smoke":{"producer":"Probe","params":{"n":"5"}},"out_of_scope":["Changing the manuscript"]}"""

    fun testRenderAndParseRoundTrip() {
        val plan = approvedPlan(commit = false)
        val parsed = Plan.parse(plan.render())!!
        assertEquals(plan, parsed)
        assertTrue(plan.render().contains("```yaml smoke"))
    }

    fun testParseReadsWhatAPersonEdited() {
        val text = approvedPlan(commit = false).render().replace("- Producer `probe` declares", "- Extra check by hand\n- Producer `probe` declares")
        assertEquals("Extra check by hand", Plan.parse(text)!!.acceptanceCriteria.first())
    }

    fun testParseRejectsBrokenPlansWithReasons() {
        val problems = mutableListOf<String>()
        assertNull(Plan.parse("no frontmatter", problems))
        assertTrue(problems.single(), "frontmatter" in problems.single())
        val noSmoke = approvedPlan(commit = false).render().replace(Regex("```yaml smoke.*?```", RegexOption.DOT_MATCHES_ALL), "")
        val p2 = mutableListOf<String>()
        assertNull(Plan.parse(noSmoke, p2))
        assertTrue(p2.single(), "smoke" in p2.single())
        val badId = approvedPlan(commit = false).render().replace("id: plan-trust-probe-m4n8r1", "id: nope")
        assertNull(Plan.parse(badId, mutableListOf()))
    }

    fun testPlanFromIdeaWritesADraftFromTheIdea() {
        fake.reply(planJson)
        val plan = plans.planFromIdea(ideaId)

        assertEquals(PlanStatus.DRAFT, plan.status)
        assertTrue(Plan.isValidId(plan.id))
        assertEquals(IdeaRef(ideaId, 2, "kb-3vw0f207sqhmnf7wbj3bk3fda8"), plan.idea)
        assertEquals("probe", plan.smoke.producer)
        assertEquals(mapOf("n" to "5"), plan.smoke.params)
        assertTrue(plan.acceptanceCriteria.first(), "tests: $ideaId@2" in plan.acceptanceCriteria.first())
        assertTrue("The probe writes out/m.json" in plan.acceptanceCriteria)
        val file = File(base, ".acadus/plans/${plan.id}.md")
        assertTrue(file.isFile)
        assertEquals(plan, plans.load(plan.id))

        val (job, _) = fake.submitted.single()
        assertEquals(AgentRole.PLAN, job.role)
        assertEquals(AgentKind.COMPLETION, job.kind)
        assertEquals("plan", job.promptTemplate!!.id)
        assertEquals(1, job.promptTemplate!!.version)
        assertTrue(job.prompt, "Developers calibrate trust better" in job.prompt)
        assertTrue(job.prompt, "showing uncertainty improved calibration" in job.prompt)
        assertTrue(job.prompt, "Second statement" in job.prompt)
        assertTrue(job.prompt, "existing" in job.prompt)
        assertTrue(job.prompt, "- ${"existing"}: script scripts/existing.py" in job.prompt)
        assertFalse("{{" in job.prompt)
    }

    fun testPlanFromIdeaNeedsTheIdeaToExist() {
        fake.reply(planJson)
        val e = refused { plans.planFromIdea("idea-missing-abcdef") }
        assertTrue(e.message, "not found" in e.message!!)
        assertTrue(fake.submitted.isEmpty())
    }

    fun testPlanFromIdeaWithoutAKnowledgeBase() {
        File(base, "literature").deleteRecursively()
        val e = refused { plans.planFromIdea(ideaId) }
        assertTrue(e.message, e.message!!.isNotBlank())
        assertTrue(fake.submitted.isEmpty())
    }

    fun testPlanFromIdeaReportsAnUnavailableEngine() {
        fake.behavior = { _, h -> h.complete(AgentResult(AgentStatus.FAILED, error = "not logged in", engineUnavailable = true)) }
        val e = refused { plans.planFromIdea(ideaId) }
        assertTrue(e.message, "not available" in e.message!! && "not logged in" in e.message!!)
        assertTrue(File(base, ".acadus/plans").listFiles().isNullOrEmpty())
    }

    fun testPlanFromIdeaRefusesAReplyThatIsNotAPlan() {
        fake.reply("""{"title":"x"}""")
        refused { plans.planFromIdea(ideaId) }
        fake.reply("""{"title":"x","brief":"b","approach":"a","acceptance_criteria":[],"smoke":{"producer":"  "},"out_of_scope":[]}""")
        refused { plans.planFromIdea(ideaId) }
    }

    fun testApproveRecordsWhoAndWhen() {
        fake.reply(planJson)
        val draft = plans.planFromIdea(ideaId)
        val approved = plans.approve(draft.id, "Roham")
        assertEquals(PlanStatus.APPROVED, approved.status)
        assertEquals("Roham", approved.approvedBy)
        assertNotNull(approved.approvedAt)
        assertEquals(approved, plans.load(draft.id))
        // Approving again keeps the first approval.
        assertEquals(approved, plans.approve(draft.id, "Someone else"))
    }

    fun testApproveRefusesAnImplementedPlanAndAnEmptyBrief() {
        val done = approvedPlan(commit = false).copy(status = PlanStatus.IMPLEMENTED)
        plans.write(done)
        refused { plans.approve(done.id, "x") }
        plans.write(done.copy(status = PlanStatus.DRAFT, brief = ""))
        val e = refused { plans.approve(done.id, "x") }
        assertTrue(e.message, "brief" in e.message!!)
    }

    fun testLoadReportsAMissingPlan() {
        val e = refused { plans.load("plan-nope-abcdef") }
        assertTrue(e.message, "no plan" in e.message!!)
    }

    fun testPlanJobIsReadOnlyCompletion() {
        fake.reply(planJson)
        plans.planFromIdea(ideaId)
        assertEquals(PermissionProfile.READ_ONLY, fake.submitted.single().first.permissions.profile)
    }
}
