package io.acadus.engine

/**
 * A curated skill offered through the Acadus Skill Registry. Each entry ships a folder under
 * `resources/skills/<id>/`. `resources/skills/files.json` lists the files that [SkillRegistryService] installs
 * verbatim into a project's `.claude/skills/<id>/`, so Claude Code (or any other agent reading `.claude/skills/`) picks it up.
 * [sourceName]/[sourceUrl]/[license] surface attribution for skills adapted from external guides;
 * they are null for skills authored by the Acadus team. All entries but `latex-advice` are copies of the skills of
 * the Claude Code plugin, written by `scripts/sync-registry-skills.py`.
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
    ),

    FIGURE_OPTIONS(
        id = "figure-options",
        displayName = "Figure Options",
        summary = "Proposes two to four designs of a TikZ figure from your code or method, built from " +
            "drawings of networks, data, code and results, and shows them side by side at printed " +
            "size so you can choose one.",
        sourceName = null,
        sourceUrl = null,
        license = null
    ),

    TIKZ_DIAGRAMS(
        id = "tikz-diagrams",
        displayName = "TikZ Diagrams",
        summary = "Draws, changes and checks TikZ figures with the Acadus diagram tools, which the VS Code " +
            "extension and the acadus command line have.",
        sourceName = null,
        sourceUrl = null,
        license = null
    ),
    SLIDES(
        id = "slides",
        displayName = "Slides",
        summary = "Makes and improves a talk as a Beamer deck with the values and figures of the paper, using the " +
            "Acadus slide tools of the VS Code extension and the acadus command line.",
        sourceName = null,
        sourceUrl = null,
        license = null
    ),

    PLAIN_WRITING(
        id = "plain-writing",
        displayName = "Plain Writing",
        summary = "Reads a draft for the patterns that make text sound generic or written by a chatbot, and " +
            "proposes clearer wording.",
        sourceName = "Wikipedia, Signs of AI writing",
        sourceUrl = "https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing",
        license = "CC BY-SA 4.0"
    ),

    STYLE_COUNTS(
        id = "style-counts",
        displayName = "Style Counts",
        summary = "Counts grammatical features and word choices in a .tex file and compares them with " +
            "published measurements of human and model writing. Needs Python 3.",
        sourceName = null,
        sourceUrl = null,
        license = null
    ),

    CITATIONS(
        id = "citations",
        displayName = "Citation Check",
        summary = "Checks that the entries of a .bib file are real papers with the right title, authors, " +
            "year and venue. Needs acadus-kb.",
        sourceName = null,
        sourceUrl = null,
        license = null
    );

    override fun toString(): String = displayName

    companion object {
        fun fromId(id: String): AcadusSkill? = entries.firstOrNull { it.id == id }
    }
}
