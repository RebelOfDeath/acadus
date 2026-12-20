package com.jetbrains.acadus.engine

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import java.io.File

/**
 * Lists the bundled [AcadusSkill] entries and tracks whether each is installed into this project's
 * `.claude/skills/<id>/`, so both agents and the user can rely on `.claude/skills/` as the single
 * source of truth for "is this skill active here" rather than a separate settings flag that could
 * drift from the filesystem.
 */
@Service(Service.Level.PROJECT)
class SkillRegistryService(private val project: Project) {

    data class SkillStatus(val skill: AcadusSkill, val installed: Boolean)

    fun listSkills(): List<SkillStatus> = AcadusSkill.entries.map { SkillStatus(it, isInstalled(it)) }

    fun isInstalled(skill: AcadusSkill): Boolean {
        val base = project.basePath ?: return false
        return skillFile(base, skill).exists()
    }

    /** Copies the bundled SKILL.md into the project; overwrites a previous install of the same skill. */
    fun install(skill: AcadusSkill): Boolean {
        val base = project.basePath ?: return false
        val content = skillResource(skill.id) ?: return false
        val target = skillFile(base, skill)
        target.parentFile.mkdirs()
        target.writeText(content)
        LocalFileSystem.getInstance().refreshIoFiles(listOf(target.parentFile))
        return true
    }

    fun uninstall(skill: AcadusSkill): Boolean {
        val base = project.basePath ?: return false
        val dir = skillFile(base, skill).parentFile
        val existed = dir.exists()
        dir.deleteRecursively()
        LocalFileSystem.getInstance().refreshIoFiles(listOf(dir))
        return existed
    }

    private fun skillFile(base: String, skill: AcadusSkill) = File(base, ".claude/skills/${skill.id}/SKILL.md")

    private fun skillResource(skillId: String): String? = runCatching {
        SkillRegistryService::class.java.getResourceAsStream("/skills/$skillId/SKILL.md")
            ?.readBytes()?.toString(Charsets.UTF_8)
    }.getOrNull()
}
