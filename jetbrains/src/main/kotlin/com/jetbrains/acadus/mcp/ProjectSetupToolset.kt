package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.engine.AcadusSkill
import com.jetbrains.acadus.engine.DirDiffUtil
import com.jetbrains.acadus.engine.PaperTemplate
import com.jetbrains.acadus.engine.ProjectScaffolder
import com.jetbrains.acadus.engine.SkillRegistryService
import com.jetbrains.acadus.engine.TemplateMigrationService
import com.jetbrains.acadus.engine.latex.LaTeXPdfSyncService
import com.jetbrains.acadus.settings.AcadusProjectSettings
import kotlinx.serialization.Serializable
import java.io.File

@Serializable
data class TemplateInfo(val id: String, val name: String, val manuscriptFiles: List<String>, val current: Boolean)

@Serializable
data class TemplateList(val templates: List<TemplateInfo>)

@Serializable
data class ScaffoldReport(
    val dryRun: Boolean,
    val manuscriptRoot: String,
    val template: String,
    val created: List<String>,
    val skipped: List<String>
)

@Serializable
data class MigrationFileChange(val path: String, val change: String, val currentFile: String?, val proposedFile: String?)

@Serializable
data class MigrationProposal(
    val from: String,
    val to: String,
    val compileSucceeded: Boolean,
    val compileErrorSummary: String?,
    val claudeSummary: String,
    val infrastructureChanges: List<MigrationFileChange>,
    val contentChanges: List<MigrationFileChange>,
    val note: String
)

@Serializable
data class MigrationOutcome(val applied: Boolean, val template: String, val acceptedFiles: List<String>, val keptFiles: List<String>)

@Serializable
data class SkillInfo(val id: String, val name: String, val summary: String, val installed: Boolean, val source: String?, val license: String?)

@Serializable
data class SkillList(val skills: List<SkillInfo>)

/** Initialize Research Project, Change Paper Template and the Skill Registry, without their dialogs. */
internal class ProjectSetupOps(private val project: Project) {

    private val settings get() = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
    private val migrations get() = project.service<TemplateMigrationService>()
    private val session get() = AcadusMcpSession.getInstance(project)

    fun templates(): TemplateList = TemplateList(PaperTemplate.entries.map {
        TemplateInfo(it.id, it.displayName, it.manuscriptFiles, current = it.id == AcadusProjectSettings.getInstance(project).paperTemplate())
    })

    fun initialize(manuscriptRoot: String, templateId: String, options: ProjectScaffolder.ScaffoldOptions, dryRun: Boolean): ScaffoldReport {
        val template = template(templateId)
        val root = manuscriptRoot.trim().trim('/').ifBlank { "paper" }
        if (root.contains("..")) toolError("The manuscript root must be a folder inside the project.")
        val opts = options.copy(paperTemplate = template.id)

        if (dryRun) {
            // Same preview the Initialize dialog shows: scaffold into a throwaway directory.
            val tmp = kotlin.io.path.createTempDirectory("acadus-scaffold").toFile()
            try {
                val result = ProjectScaffolder.scaffold(tmp, root, opts)
                return ScaffoldReport(true, "$root/", template.id, result.created, result.skipped)
            } finally {
                tmp.deleteRecursively()
            }
        }

        val result = ProjectScaffolder.scaffold(project.baseDirFile(), root, opts)
        settings.manuscriptRoot = "$root/"
        settings.paperTemplate = template.id
        project.rebuildGraph()
        // As after the dialog: open the manuscript for the user and get a PDF compiling.
        ApplicationManager.getApplication().invokeLater {
            if (!project.isDisposed) project.service<LaTeXPdfSyncService>().openManuscriptAndCompile()
        }
        return ScaffoldReport(false, "$root/", template.id, result.created, result.skipped)
    }

    fun prepareMigration(toTemplateId: String, allowUncommittedChanges: Boolean, indicator: ProgressIndicator): MigrationProposal {
        project.requireAcadusProject()
        val baseDir = project.baseDirFile()
        val from = PaperTemplate.fromId(AcadusProjectSettings.getInstance(project).paperTemplate())
        val to = template(toTemplateId)
        if (to == from) toolError("The manuscript already uses the ${to.displayName} template.")
        session.migration?.let { toolError("A migration to ${it.to.id} is already pending; apply or discard it first.") }

        val git = migrations.checkGitStatus(baseDir)
        if (git.isRepo && !git.isClean && !allowUncommittedChanges) {
            toolError(
                "There are ${git.changedFiles.size} uncommitted change(s). Applying a migration overwrites manuscript " +
                    "files, so commit first, or pass allowUncommittedChanges=true if the user agreed to proceed."
            )
        }

        val manuscriptRoot = settings.manuscriptRoot.ifBlank { "paper/" }.trimEnd('/')
        val preview = migrations.prepareMigration(baseDir, manuscriptRoot, from, to, indicator)
            .getOrElse { toolError("Template migration failed: ${it.message}") }
        session.migration = AcadusMcpSession.PendingMigration(preview, from, to)

        fun describe(change: DirDiffUtil.Change) = MigrationFileChange(
            path = change.path,
            change = when (change) {
                is DirDiffUtil.Change.Added -> "added"
                is DirDiffUtil.Change.Removed -> "removed"
                is DirDiffUtil.Change.Modified -> "modified"
            },
            currentFile = File(preview.realManuscriptDir, change.path).takeIf { it.exists() }?.let { project.relativize(it) },
            proposedFile = File(preview.shadowManuscriptDir, change.path).takeIf { it.exists() }?.let { project.relativize(it) }
        )
        val infra = migrations.infraChanges(preview)
        return MigrationProposal(
            from = from.id,
            to = to.id,
            compileSucceeded = preview.compileSucceeded,
            compileErrorSummary = preview.compileErrorSummary,
            claudeSummary = preview.claudeSummary,
            infrastructureChanges = infra.map { describe(it) },
            contentChanges = preview.changes.filter { it !in infra }.map { describe(it) },
            note = "Diff currentFile against proposedFile to review each content change, then call " +
                "acadus_apply_template_migration (infrastructure files are always applied) or acadus_discard_template_migration."
        )
    }

    fun applyMigration(acceptAll: Boolean, acceptPaths: List<String>, rejectPaths: List<String>): MigrationOutcome {
        val pending = session.migration ?: toolError("No template migration is pending; call acadus_prepare_template_migration first.")
        val candidates = migrations.contentCandidates(pending.preview).associateBy { it.path }
        (acceptPaths + rejectPaths).firstOrNull { it !in candidates }?.let {
            toolError("'$it' is not one of the migration's content changes: ${candidates.keys.joinToString()}")
        }
        val accepted = candidates.keys.filter { if (acceptAll) it !in rejectPaths else it in acceptPaths }
        // Accepted paths take the proposed content (null deletes); everything else is left as is.
        val results = accepted.associateWith { candidates.getValue(it).incomingContent }
        migrations.applyPartial(project.baseDirFile(), pending.preview, results, pending.to)
        session.migration = null
        project.rebuildGraph()
        return MigrationOutcome(true, pending.to.id, accepted, candidates.keys.filter { it !in accepted })
    }

    fun discardMigration(): MigrationOutcome {
        val pending = session.migration ?: toolError("No template migration is pending.")
        migrations.discardMigration(pending.preview)
        session.migration = null
        return MigrationOutcome(false, pending.from.id, emptyList(), emptyList())
    }

    fun skills(): SkillList = SkillList(project.service<SkillRegistryService>().listSkills().map { status ->
        val skill = status.skill
        SkillInfo(skill.id, skill.displayName, skill.summary, status.installed, skill.sourceUrl, skill.license)
    })

    fun installSkill(id: String, install: Boolean): SkillList {
        val skill = AcadusSkill.fromId(id) ?: toolError("Unknown skill '$id'. acadus_list_skills lists them.")
        val registry = project.service<SkillRegistryService>()
        val ok = if (install) registry.install(skill) else registry.uninstall(skill)
        if (!ok) toolError("Could not ${if (install) "install" else "uninstall"} '$id'.")
        return skills()
    }

    private fun template(id: String): PaperTemplate =
        PaperTemplate.entries.firstOrNull { it.id == id.trim().lowercase() }
            ?: toolError("Unknown template '$id'. Use one of ${PaperTemplate.entries.joinToString { it.id }}.")
}

class AcadusProjectSetupToolset : McpToolset {

    @McpTool(name = "acadus_list_templates")
    @McpDescription("Lists the bundled paper templates (venue class and style files) and which one the manuscript uses.")
    suspend fun listTemplates(): TemplateList = acadusCall { ProjectSetupOps(it).templates() }

    @McpTool(name = "acadus_initialize_project")
    @McpDescription(
        "Scaffolds the open repository as an Acadus research project: data/, scripts/, results/, figures/, " +
        "the manuscript folder with the chosen venue template, .acadus/manifest.yaml, agent skills and a " +
        "CLAUDE.md section. Only creates what is missing. Use dryRun to list what it would create first."
    )
    suspend fun initializeProject(
        @McpDescription("Manuscript folder inside the project.") manuscriptRoot: String = "paper",
        @McpDescription("Template id from acadus_list_templates.") template: String = "plain",
        @McpDescription("Add scripts/example_producer.py.") createExampleProducer: Boolean = false,
        @McpDescription("Run git init when the folder is not a repository.") initGit: Boolean = false,
        @McpDescription("Add acadus-exp (the artifact helper and runner) to requirements.txt.") appendRequirements: Boolean = true,
        @McpDescription("Add generated results and figures to .gitignore.") gitignoreArtifacts: Boolean = false,
        @McpDescription("Only report what would be created.") dryRun: Boolean = false
    ): ScaffoldReport = acadusCall {
        val options = ProjectScaffolder.ScaffoldOptions(createExampleProducer, initGit, appendRequirements, gitignoreArtifacts, template)
        ProjectSetupOps(it).initialize(manuscriptRoot, template, options, dryRun)
    }

    @McpTool(name = "acadus_prepare_template_migration")
    @McpDescription(
        "Prepares moving the manuscript to another venue template: copies it to a shadow folder, swaps " +
        "the venue files, lets Claude Code reconcile the content there, and compile-checks the result. " +
        "Nothing in the real manuscript changes until acadus_apply_template_migration. Takes minutes and " +
        "runs Claude Code, so the IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun prepareTemplateMigration(
        @McpDescription("Target template id from acadus_list_templates.") toTemplate: String,
        @McpDescription("Proceed although git has uncommitted changes; only when the user agreed.") allowUncommittedChanges: Boolean = false
    ): MigrationProposal {
        confirmWithUser("Acadus: change paper template", "An AI agent wants to migrate the manuscript to the '$toTemplate' template using Claude Code.")
        return acadusTask("Acadus: preparing template migration") { project, indicator ->
            ProjectSetupOps(project).prepareMigration(toTemplate, allowUncommittedChanges, indicator)
        }
    }

    @McpTool(name = "acadus_apply_template_migration")
    @McpDescription(
        "Applies the pending template migration: venue infrastructure files always, and the content files " +
        "you accept (all by default, minus rejectPaths; or only acceptPaths when acceptAll is false). " +
        "Rejected files keep their current content. Then recompiles."
    )
    suspend fun applyTemplateMigration(
        @McpDescription("Accept every content change except rejectPaths.") acceptAll: Boolean = true,
        @McpDescription("Content paths to accept when acceptAll is false.") acceptPaths: List<String> = emptyList(),
        @McpDescription("Content paths to keep as they are.") rejectPaths: List<String> = emptyList()
    ): MigrationOutcome = acadusCall { ProjectSetupOps(it).applyMigration(acceptAll, acceptPaths, rejectPaths) }

    @McpTool(name = "acadus_discard_template_migration")
    @McpDescription("Discards the pending template migration without touching the manuscript.")
    suspend fun discardTemplateMigration(): MigrationOutcome = acadusCall { ProjectSetupOps(it).discardMigration() }

    @McpTool(name = "acadus_list_skills")
    @McpDescription("Lists the curated agent skills Acadus can install into .claude/skills/ and whether each is installed.")
    suspend fun listSkills(): SkillList = acadusCall { ProjectSetupOps(it).skills() }

    @McpTool(name = "acadus_install_skill")
    @McpDescription("Installs (or, with install=false, removes) a skill from the Acadus skill registry in .claude/skills/.")
    suspend fun installSkill(
        @McpDescription("Skill id from acadus_list_skills.") skillId: String,
        @McpDescription("false removes the skill instead.") install: Boolean = true
    ): SkillList = acadusCall { ProjectSetupOps(it).installSkill(skillId, install) }
}
