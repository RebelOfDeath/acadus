package com.jetbrains.acadus.engine

/**
 * A curated skill offered through the Acadus Skill Registry. Each entry ships a `SKILL.md` under
 * `resources/skills/<id>/`, installed verbatim into a project's `.claude/skills/<id>/SKILL.md` by
 * [SkillRegistryService] so Claude Code (or any other agent reading `.claude/skills/`) picks it up.
 * [sourceName]/[sourceUrl]/[license] surface attribution for skills adapted from external guides;
 * they are null for skills authored by the Acadus team.
 */
enum class AcadusSkill(
    val id: String,
    val displayName: String,
    val summary: String,
    val sourceName: String?,
    val sourceUrl: String?,
    val license: String?
) {
    LATEX_ADVICE(
        id = "latex-advice",
        displayName = "LaTeX Writing Advice",
        summary = "Checklist covering LaTeX source hygiene, build/CI, bibliography management, " +
            "math/table/figure formatting, typography, and scientific writing style.",
        sourceName = "Diomidis Spinellis -- latex-advice",
        sourceUrl = "https://github.com/dspinellis/latex-advice",
        license = "CC BY-SA 4.0"
    );

    override fun toString(): String = displayName

    companion object {
        fun fromId(id: String): AcadusSkill? = entries.firstOrNull { it.id == id }
    }
}
