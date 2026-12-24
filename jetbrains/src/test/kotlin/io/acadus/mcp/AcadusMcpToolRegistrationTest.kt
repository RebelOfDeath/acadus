package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.McpToolsProvider
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.testFramework.fixtures.BasePlatformTestCase

/**
 * Guards the contract with the IDE's MCP server: every Acadus toolset is registered, and the
 * server's reflection can build a schema for every tool (an unsupported parameter or result
 * type would otherwise only fail at runtime, when an agent lists the tools).
 */
class AcadusMcpToolRegistrationTest : BasePlatformTestCase() {

    private fun acadusTools() = McpToolsProvider.EP.extensionList
        .flatMap { it.getTools() }
        .filter { it.descriptor.name.startsWith("acadus_") }

    fun testEveryAcadusToolHasADescribedSchema() {
        val tools = acadusTools()
        assertTrue("no acadus_ tools registered", tools.isNotEmpty())
        for (tool in tools) {
            val descriptor = tool.descriptor
            assertTrue("${descriptor.name} has no description", descriptor.description.isNotBlank())
            assertNotNull("${descriptor.name} has no input schema", descriptor.inputSchema)
        }
    }

    fun testNoToolsetIsDroppedByTheServer() {
        // The server logs and skips a whole toolset when any one of its tools has an unsupported
        // signature (a bare List result, for one), so compare against what the classes declare.
        val declared = McpToolset.EP.extensionList
            .filter { it.javaClass.name.startsWith("io.acadus.") }
            .flatMap { set -> set.javaClass.methods.mapNotNull { it.getAnnotation(McpTool::class.java)?.name } }
        assertEquals(declared.sorted(), acadusTools().map { it.descriptor.name }.sorted())
    }

    fun testDescriptionsAreTrimmed() {
        val status = acadusTools().single { it.descriptor.name == "acadus_status" }
        assertFalse(status.descriptor.description, status.descriptor.description.startsWith(" ") || "\n        " in status.descriptor.description)
    }

    fun testToolNamesAreUnique() {
        val names = acadusTools().map { it.descriptor.name }
        assertEquals(names.groupBy { it }.filterValues { it.size > 1 }.keys.toString(), names.size, names.toSet().size)
    }

    fun testDescriptionsAvoidDashPunctuation() {
        // House style for all user-facing text: no em or en dashes.
        for (tool in acadusTools()) {
            val text = tool.descriptor.description + tool.descriptor.inputSchema.propertiesSchema.toString()
            assertFalse("${tool.descriptor.name} uses a dash", text.contains('\u2014') || text.contains('\u2013'))
        }
    }

    fun testStatusSchemaExposesReindexFlag() {
        val status = acadusTools().single { it.descriptor.name == "acadus_status" }
        assertTrue(status.descriptor.inputSchema.propertiesSchema.toString(), "reindex" in status.descriptor.inputSchema.propertiesSchema)
    }

    fun testIdeationToolsAreRegisteredWithTheirArguments() {
        // The server adds its own projectPath argument to every tool.
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"
        fun required(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.requiredProperties.toSet() - "projectPath"

        assertEquals(setOf("runId", "format"), args("acadus_export_run"))
        assertEquals(setOf("runId"), required("acadus_export_run"))
        assertEquals(setOf("runId", "outcome", "statement", "tests"), args("acadus_record_result"))
        assertEquals(setOf("runId", "outcome", "statement"), required("acadus_record_result"))
        val description = acadusTools().single { it.descriptor.name == "acadus_record_result" }.descriptor.description
        assertTrue(description, "supported is false" in description)
    }

    fun testCheckCitationsIsRegisteredWithItsArguments() {
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"
        fun required(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.requiredProperties.toSet() - "projectPath"

        assertEquals(setOf("bibPath", "offline", "only"), args("acadus_check_citations"))
        assertEquals(emptySet<String>(), required("acadus_check_citations"))
    }

    fun testTrajectoryToolsAreRegisteredWithTheirArguments() {
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"
        fun required(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.requiredProperties.toSet() - "projectPath"

        assertEquals(setOf("ideaId", "kinds", "version", "limit", "open"), args("acadus_idea_trajectory"))
        assertEquals(setOf("ideaId"), required("acadus_idea_trajectory"))
        assertEquals(setOf("resultId", "send", "session"), args("acadus_discuss_result"))
        assertEquals(setOf("resultId"), required("acadus_discuss_result"))
        val discuss = acadusTools().single { it.descriptor.name == "acadus_discuss_result" }.descriptor.description
        assertTrue(discuss, "calls a model" in discuss && "costs money" in discuss)
    }

    fun testAgentToolsAreRegisteredWithTheirArguments() {
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"
        fun required(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.requiredProperties.toSet() - "projectPath"

        assertEquals(setOf("role", "status", "limit"), args("acadus_agent_jobs"))
        assertTrue(required("acadus_agent_jobs").isEmpty())
        assertEquals(setOf("check", "engine"), args("acadus_agent_engines"))
        assertTrue(required("acadus_agent_engines").isEmpty())
        val description = acadusTools().single { it.descriptor.name == "acadus_agent_jobs" }.descriptor.description
        assertTrue(description, ".acadus/agent-jobs/" in description && "timed_out" in description)
    }

    fun testTextRuleToolsAreRegisteredWithTheirArguments() {
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"

        assertTrue(args("acadus_check_rules").isEmpty())
        assertEquals(setOf("file"), args("acadus_check_text"))
        assertEquals(setOf("rules"), args("acadus_suggest_wording"))
        assertEquals(setOf("ids", "dismissIds"), args("acadus_apply_rules"))
        assertEquals(setOf("rules"), args("acadus_accept_rules"))
        val rules = acadusTools().single { it.descriptor.name == "acadus_accept_rules" }.descriptor.inputSchema.propertiesSchema.getValue("rules").toString()
        assertTrue(rules, "The line of the rule comment, from 1." in rules)
    }

    fun testCommentToolsAreRegisteredAndNoneOfThemChangesAThread() {
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"
        fun required(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.requiredProperties.toSet() - "projectPath"

        assertEquals(setOf("file", "threadId", "includeResolved"), args("acadus_comments_list"))
        assertEquals(emptySet<String>(), required("acadus_comments_list"))
        assertEquals(setOf("file", "quote", "text"), required("acadus_comments_start"))
        assertEquals(setOf("threadId", "text"), args("acadus_comments_reply"))
        // Resolving, reopening, editing and deleting are for people.
        assertEquals(
            listOf("acadus_comments_list", "acadus_comments_reply", "acadus_comments_start"),
            acadusTools().map { it.descriptor.name }.filter { "comment" in it }.sorted()
        )
    }

    fun testRunnerToolsAreRegistered() {
        val names = acadusTools().map { it.descriptor.name }
        assertTrue(names.toString(), "acadus_targets" in names)
        assertTrue(names.toString(), "acadus_check_target" in names)
    }

    fun testExperimentToolsAreRegisteredWithTheirArguments() {
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"
        fun required(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.requiredProperties.toSet() - "projectPath"

        assertTrue(args("acadus_experiments").isEmpty())
        for (name in listOf("acadus_experiment_status", "acadus_experiment_compare", "acadus_cancel_experiment")) {
            assertEquals(name, setOf("experimentId"), args(name))
            assertEquals(name, setOf("experimentId"), required(name))
        }
        assertEquals(setOf("experimentId", "target", "rerun"), args("acadus_run_experiment"))
        assertEquals(setOf("experimentId"), required("acadus_run_experiment"))
        assertEquals(setOf("experimentId", "outcome", "statement", "tests"), args("acadus_record_experiment_result"))
        assertEquals(setOf("experimentId", "outcome", "statement"), required("acadus_record_experiment_result"))
        val description = acadusTools().single { it.descriptor.name == "acadus_record_experiment_result" }.descriptor.description
        assertTrue(description, "supported is false" in description && "experimentIncluded" in description)
    }

    fun testImplementationToolsAreRegisteredWithTheirArguments() {
        fun args(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.propertiesSchema.keys - "projectPath"
        fun required(name: String) = acadusTools().single { it.descriptor.name == name }.descriptor.inputSchema.requiredProperties.toSet() - "projectPath"

        assertEquals(setOf("ideaId"), required("acadus_plan_idea"))
        assertEquals(setOf("status"), args("acadus_plans"))
        assertEquals(setOf("planId"), required("acadus_approve_plan"))
        assertEquals(setOf("planId", "commitPlan"), args("acadus_implement_plan"))
        assertEquals(setOf("planId"), required("acadus_implement_plan"))
        assertEquals(setOf("planId", "confirm"), args("acadus_implementation_feedback"))
        assertEquals(setOf("planId"), required("acadus_implementation_feedback"))
        assertEquals(setOf("planId"), required("acadus_review_implementation"))
        assertEquals(setOf("planId", "force"), args("acadus_mark_plan_implemented"))
        val feedback = acadusTools().single { it.descriptor.name == "acadus_implementation_feedback" }.descriptor.description
        assertTrue(feedback, "confirm" in feedback && "brave mode" in feedback)
    }
}
