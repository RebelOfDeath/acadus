package io.acadus

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.engine.AcadusSkill
import io.acadus.engine.SkillRegistryService
import java.io.File

class SkillRegistryServiceTest : BasePlatformTestCase() {

    private fun skillFile(skill: AcadusSkill): File =
        File(project.basePath!!, ".claude/skills/${skill.id}/SKILL.md")

    override fun tearDown() {
        try {
            AcadusSkill.entries.forEach { skillFile(it).parentFile.deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    fun testSkillStartsUninstalled() {
        val service = project.service<SkillRegistryService>()
        assertFalse(service.isInstalled(AcadusSkill.LATEX_ADVICE))
        assertTrue(service.listSkills().none { it.installed })
    }

    fun testInstallCopiesBundledSkillMdIntoClaudeSkillsDir() {
        val service = project.service<SkillRegistryService>()

        assertTrue(service.install(AcadusSkill.LATEX_ADVICE))

        val file = skillFile(AcadusSkill.LATEX_ADVICE)
        assertTrue(file.exists())
        assertTrue("installed skill must carry attribution", file.readText().contains("dspinellis/latex-advice"))
        assertTrue(service.isInstalled(AcadusSkill.LATEX_ADVICE))
        assertTrue(service.listSkills().first { it.skill == AcadusSkill.LATEX_ADVICE }.installed)
    }

    fun testEverySkillInstallsWithAllItsFiles() {
        val service = project.service<SkillRegistryService>()
        AcadusSkill.entries.forEach { skill -> assertTrue(skill.id, service.install(skill)) }

        assertTrue(service.listSkills().all { it.installed })
        val figures = skillFile(AcadusSkill.FIGURE_OPTIONS).parentFile
        assertTrue(File(figures, "scripts/new-options.mjs").readText().isNotBlank())
        assertTrue(File(figures, "components").listFiles().orEmpty().size > 20)
        assertTrue(File(skillFile(AcadusSkill.STYLE_COUNTS).parentFile, "scripts/style_counts.py").exists())
        assertFalse(File(skillFile(AcadusSkill.LATEX_ADVICE).parentFile, "NOTICE.md").exists())
    }

    fun testUninstallRemovesTheSkillDirectory() {
        val service = project.service<SkillRegistryService>()
        service.install(AcadusSkill.LATEX_ADVICE)

        assertTrue(service.uninstall(AcadusSkill.LATEX_ADVICE))

        assertFalse(skillFile(AcadusSkill.LATEX_ADVICE).exists())
        assertFalse(service.isInstalled(AcadusSkill.LATEX_ADVICE))
    }

    fun testUninstallOfNeverInstalledSkillReturnsFalse() {
        val service = project.service<SkillRegistryService>()
        assertFalse(service.uninstall(AcadusSkill.LATEX_ADVICE))
    }
}
