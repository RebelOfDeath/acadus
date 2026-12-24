package io.acadus.agents

import io.acadus.engine.PaperTemplate
import junit.framework.TestCase
import java.security.MessageDigest

class PromptTemplatesTest : TestCase() {

    private fun sha256(text: String) =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

    fun testEveryIndexedTemplateLoadsAtItsCurrentVersion() {
        assertTrue(PromptTemplates.ids().containsAll(listOf(PromptTemplates.REWRITE_SYSTEM, PromptTemplates.TEMPLATE_MIGRATION_RECONCILE, PromptTemplates.TEXT_CHECK_SYSTEM, PromptTemplates.TEXT_WORDING_SYSTEM)))
        for (id in PromptTemplates.ids()) {
            val template = PromptTemplates.load(id)
            assertEquals(id, template.id)
            assertTrue(template.text.isNotBlank())
            assertEquals(PromptRef(id, template.version), template.ref)
        }
    }

    fun testRewriteSystemPromptIsTheTextThatShippedBeforeTemplatesExisted() {
        // The digest is that of prompts/rewrite_system.txt on main before it moved into the template mechanism.
        val template = PromptTemplates.load(PromptTemplates.REWRITE_SYSTEM)
        assertEquals(1, template.version)
        assertEquals("c6ad3ffa5626c7efc0aaa6e575717d9ba044dd8e286b1947e7b735297469c3c0", sha256(template.text))
    }

    /** The prompt TemplateMigrationService built inline before it moved into a template. */
    private fun legacyMigrationPrompt(displayName: String, skill: String, referenceMainTex: String) = buildString {
        appendLine("This LaTeX manuscript is being migrated to the $displayName template.")
        appendLine("main.tex (in the current directory) is the root document. It may \\input or \\include")
        appendLine("other .tex files in this directory or its subdirectories (e.g. one file per section);")
        appendLine("check for those and reconcile them too wherever the new venue's conventions apply to")
        appendLine("their content, not just main.tex.")
        appendLine("The venue's class/style files in this directory have already been swapped in.")
        appendLine("Reconcile the manuscript against the venue's conventions below, making the MINIMUM")
        appendLine("changes necessary for compliance. Preserve all real author-written content exactly:")
        appendLine("title, author names/affiliations if present, abstract, section text, tables, figures,")
        appendLine("and citations. Only adjust what the new venue actually requires: preamble/class")
        appendLine("options, caption placement, class-specific author/affiliation macros, the")
        appendLine("anonymization mechanism, and bibliography style commands. Reply with a short")
        appendLine("plain-text summary of what you changed and why.")
        appendLine()
        appendLine("=== New venue's style-adherence rules ===")
        appendLine(skill)
        appendLine()
        appendLine("=== New venue's reference main.tex skeleton (for structure only, not content) ===")
        appendLine(referenceMainTex)
    }

    fun testMigrationTemplateRendersToTheOldPromptForEveryBundledTemplate() {
        val template = PromptTemplates.load(PromptTemplates.TEMPLATE_MIGRATION_RECONCILE)
        for (paper in PaperTemplate.entries) {
            if (paper == PaperTemplate.PLAIN) continue
            val skill = PromptTemplatesTest::class.java.getResourceAsStream("/templates/${paper.id}/SKILL.md")!!.readBytes().toString(Charsets.UTF_8)
            val main = PromptTemplatesTest::class.java.getResourceAsStream("/templates/${paper.id}/main.tex")!!.readBytes().toString(Charsets.UTF_8)
            assertEquals(
                paper.id,
                legacyMigrationPrompt(paper.displayName, skill, main),
                template.render(mapOf("template" to paper.displayName, "skill" to skill, "referenceMainTex" to main))
            )
        }
    }

    fun testRenderedValuesAreNotScannedForPlaceholders() {
        val template = PromptTemplate("t", 1, "a {{x}} b {{y}}")
        assertEquals("a {{y}} b 2", template.render(mapOf("x" to "{{y}}", "y" to "2")))
    }

    fun testMissingVariableIsAnError() {
        val template = PromptTemplate("t", 1, "a {{x}}")
        try {
            template.render(emptyMap())
            fail("expected an error for the missing variable")
        } catch (e: IllegalArgumentException) {
            assertTrue(e.message!!.contains("{{x}}"))
        }
    }

    fun testTextWithoutPlaceholdersIsReturnedAsIs() {
        assertEquals("plain {text}", PromptTemplate("t", 1, "plain {text}").render())
    }

    fun testUnknownTemplateAndVersionAreErrors() {
        try { PromptTemplates.load("nope"); fail() } catch (_: IllegalStateException) {}
        try { PromptTemplates.load(PromptTemplates.REWRITE_SYSTEM, 99); fail() } catch (_: IllegalStateException) {}
    }
}
