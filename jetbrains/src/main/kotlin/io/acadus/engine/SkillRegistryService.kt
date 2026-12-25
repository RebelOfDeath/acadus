package io.acadus.engine

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import kotlinx.serialization.json.Json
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

    /**
     * Copies the files of the skill into the project; overwrites a previous install of the same skill. False, with
     * nothing written, when a bundled file is missing.
     */
    fun install(skill: AcadusSkill): Boolean {
        val base = project.basePath ?: return false
        val names = resource("files.json")
            ?.let { Json.decodeFromString<Map<String, List<String>>>(it.toString(Charsets.UTF_8)) }
            ?.get(skill.id).orEmpty()
        if (names.isEmpty()) return false
        val files = names.map { name -> name to (resource("${skill.id}/$name") ?: return false) }
        val dir = skillFile(base, skill).parentFile
        // SKILL.md last: it is what marks the skill as installed.
        files.sortedBy { (name, _) -> name == "SKILL.md" }.forEach { (name, content) ->
            val target = File(dir, name)
            target.parentFile.mkdirs()
            target.writeBytes(content)
        }
        LocalFileSystem.getInstance().refreshIoFiles(listOf(dir))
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

    private fun resource(path: String): ByteArray? = runCatching {
        SkillRegistryService::class.java.getResourceAsStream("/skills/$path")?.use { it.readBytes() }
    }.getOrNull()
}
