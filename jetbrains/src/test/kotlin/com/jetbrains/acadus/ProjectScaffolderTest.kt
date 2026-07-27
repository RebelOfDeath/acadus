package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.PaperTemplate
import com.jetbrains.acadus.engine.ProjectScaffolder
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
}
