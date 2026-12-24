package io.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.engine.PaperTemplate
import io.acadus.engine.ProjectScaffolder
import java.io.File

class ProjectScaffolderTest : BasePlatformTestCase() {

    private fun scaffoldInTempDir(paperTemplate: String): File {
        val dir = kotlin.io.path.createTempDirectory().toFile()
        ProjectScaffolder.scaffold(
            dir, "paper",
            ProjectScaffolder.ScaffoldOptions(paperTemplate = paperTemplate)
        )
        return dir
    }

    fun testPlainTemplateCreatesMinimalManuscript() {
        val dir = scaffoldInTempDir(PaperTemplate.PLAIN.id)

        assertTrue(File(dir, "paper/main.tex").exists())
        assertTrue(File(dir, "paper/acadus.sty").exists())
        assertFalse("plain template must not create a style-adherence skill", File(dir, ".claude/skills/style-plain").exists())
    }

    fun testEachBundledTemplateScaffoldsManuscriptFilesAndSkill() {
        for (template in PaperTemplate.entries.filter { it != PaperTemplate.PLAIN }) {
            val dir = scaffoldInTempDir(template.id)

            for (file in template.manuscriptFiles) {
                assertTrue("$file missing for ${template.id}", File(dir, "paper/$file").exists())
            }
            assertTrue(File(dir, "paper/acadus.sty").exists())

            val mainTex = File(dir, "paper/main.tex").readText()
            assertTrue("${template.id} main.tex must load acadus.sty", mainTex.contains("\\usepackage{acadus}"))

            val skillFile = File(dir, ".claude/skills/style-${template.id}/SKILL.md")
            assertTrue("style skill missing for ${template.id}", skillFile.exists())
            assertTrue(skillFile.readText().contains("style-${template.id}"))

            val claudeMd = File(dir, "CLAUDE.md").readText()
            assertTrue("CLAUDE.md missing the ${template.id} snippet", claudeMd.contains(template.displayName.substringBefore(" (")))

            // Internal-only research/licensing files must never leak into the scaffolded project.
            assertFalse(File(dir, "paper/guidelines.md").exists())
            assertFalse(File(dir, "paper/NOTICE.md").exists())
            assertFalse(File(dir, "paper/source").exists())
        }
    }

    fun testTheCacheOfCheckTextIsIgnoredAndTheSkillStatesTheRules() {
        val dir = kotlin.io.path.createTempDirectory("scaffold").toFile()
        try {
            ProjectScaffolder.scaffold(dir, "paper/", ProjectScaffolder.ScaffoldOptions())
            assertTrue(java.io.File(dir, ".gitignore").readText().lines().contains(".acadus/text-check.json"))
            assertTrue("## Rules that keep a claim true" in java.io.File(dir, ".claude/skills/acadus/SKILL.md").readText())
        } finally {
            dir.deleteRecursively()
        }
    }

    fun testScaffoldIsIdempotent() {
        val dir = scaffoldInTempDir(PaperTemplate.ACM.id)
        val mainTexBefore = File(dir, "paper/main.tex").readText()

        val result = ProjectScaffolder.scaffold(
            dir, "paper",
            ProjectScaffolder.ScaffoldOptions(paperTemplate = PaperTemplate.ACM.id)
        )

        assertEquals(mainTexBefore, File(dir, "paper/main.tex").readText())
        assertTrue("re-running scaffold should skip existing files", result.skipped.contains("paper/main.tex"))
    }

    // --- requirements.txt --------------------------------------------------------------------------

    private fun scaffold(dir: File, appendRequirements: Boolean = true) =
        ProjectScaffolder.scaffold(dir, "paper", ProjectScaffolder.ScaffoldOptions(appendRequirements = appendRequirements))

    fun testRequirementsGetTheAcadusExpLine() {
        val dir = kotlin.io.path.createTempDirectory().toFile()

        scaffold(dir)

        assertEquals(
            "acadus-exp\n",
            File(dir, "requirements.txt").readText()
        )
        assertEquals(ProjectScaffolder.ACADUS_EXP_REQUIREMENT, File(dir, "requirements.txt").readLines().single())
        assertFalse(File(dir, "requirements.txt").readText().contains("acadus-provenance"))
    }

    fun testTheRequirementLineIsAddedOnceAndAfterExistingLines() {
        val dir = kotlin.io.path.createTempDirectory().toFile()
        File(dir, "requirements.txt").writeText("numpy>=1.26\n")

        scaffold(dir)
        scaffold(dir)

        assertEquals(listOf("numpy>=1.26", ProjectScaffolder.ACADUS_EXP_REQUIREMENT), File(dir, "requirements.txt").readLines().filter { it.isNotBlank() })
    }

    fun testARequirementThatAlreadyNamesAcadusExpIsLeftAlone() {
        for (line in listOf("acadus-exp==0.1.0", "acadus_exp @ git+https://example.org/x.git", "Acadus-Exp[mcp]>=0.2", "acadus-exp")) {
            val dir = kotlin.io.path.createTempDirectory().toFile()
            File(dir, "requirements.txt").writeText("$line\n")

            scaffold(dir)

            assertEquals(line, listOf(line), File(dir, "requirements.txt").readLines().filter { it.isNotBlank() })
        }
    }

    fun testNoRequirementsFileWhenTheOptionIsOff() {
        val dir = kotlin.io.path.createTempDirectory().toFile()

        scaffold(dir, appendRequirements = false)

        assertFalse(File(dir, "requirements.txt").exists())
    }

    fun testRequirementNameReadsThePackageOfALine() {
        assertEquals("acadus-exp", ProjectScaffolder.requirementName("acadus-exp @ git+ssh://git@github.com/x/y.git"))
        assertEquals("numpy", ProjectScaffolder.requirementName("numpy>=1.26"))
        assertEquals("acadus-exp", ProjectScaffolder.requirementName("  Acadus_Exp[extra] ; python_version>'3.9'"))
        assertNull(ProjectScaffolder.requirementName("# acadus-exp"))
        assertNull(ProjectScaffolder.requirementName("-r other.txt"))
        assertNull(ProjectScaffolder.requirementName(""))
    }

    fun testAProjectForExperimentsHasNoManuscript() {
        val dir = kotlin.io.path.createTempDirectory().toFile()
        val result = ProjectScaffolder.scaffold(dir, "paper", ProjectScaffolder.ScaffoldOptions(manuscript = false))

        assertEquals(listOf(".acadus/manifest.yaml", ".acadus/acadus.conf", ".gitignore"), result.created)
        assertFalse(File(dir, "paper").exists())
        assertFalse(File(dir, "CLAUDE.md").exists())
    }

    fun testAManuscriptThatIsAlreadyThereKeepsItsRootDocument() {
        val dir = kotlin.io.path.createTempDirectory().toFile()
        File(dir, "article.tex").writeText("% a paper\n\\documentclass{article}\n")

        val preview = ProjectScaffolder.dryRun(dir, ".", ProjectScaffolder.ScaffoldOptions())
        assertTrue(preview.skipped.toString(), "article.tex" in preview.skipped)
        assertFalse(File(dir, ".acadus").exists())

        ProjectScaffolder.scaffold(dir, ".", ProjectScaffolder.ScaffoldOptions())
        assertFalse(File(dir, "main.tex").exists())
        assertTrue(File(dir, "acadus.sty").exists())
        assertEquals("% a paper\n\\documentclass{article}\n", File(dir, "article.tex").readText())
    }

    fun testAgentsMdGetsTheSectionOnce() {
        val dir = kotlin.io.path.createTempDirectory().toFile()
        File(dir, "AGENTS.md").writeText("# Rules\n")
        assertTrue("AGENTS.md (appended)" in ProjectScaffolder.scaffold(dir, "paper", ProjectScaffolder.ScaffoldOptions()).created)
        assertTrue("AGENTS.md" in ProjectScaffolder.scaffold(dir, "paper", ProjectScaffolder.ScaffoldOptions()).skipped)
        assertTrue(File(dir, "AGENTS.md").readText().startsWith("# Rules\n\n## Acadus"))
    }
}
