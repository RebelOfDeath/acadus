package io.acadus.engine.rules

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import io.acadus.agents.AgentJob
import io.acadus.agents.AgentKind
import io.acadus.agents.AgentLimits
import io.acadus.agents.AgentOutput
import io.acadus.agents.AgentResult
import io.acadus.agents.AgentRole
import io.acadus.agents.AgentRoleResolver
import io.acadus.agents.AgentService
import io.acadus.agents.PromptTemplates
import io.acadus.engine.runformat.sha256Hex
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock

/**
 * A rule that the model proposes for a sentence, or a claim that is false and that no rule can state.
 *
 * [id] stays the same while the sentence and the rule do. [file] is relative to the project, [line] is the line of
 * the sentence, from 1, and [sentence] is without comments and with single spaces. [rule] is empty for a claim that
 * no rule can state. [state] is what the current values say about the rule (`holds`, `broken`, `cannot_check`);
 * `unverified` is the model's word alone, for an empty rule. [values] are those of the rule, as `a is 1, b is 2`.
 */
data class TextFinding(
    val id: String,
    val file: String,
    val line: Int,
    val sentence: String,
    val rule: String,
    val claim: String,
    val state: String,
    val values: String
)

/**
 * [paragraphs] use a tracked value and a model read [read] of them now. [unusable] findings were dropped, and
 * [failures] say why some paragraphs could not be read, each reason once.
 */
data class TextCheckReport(
    val findings: List<TextFinding>,
    val paragraphs: Int,
    val read: Int,
    val calls: Int,
    val unusable: Int,
    val failures: List<String>
)

data class AppliedRules(val applied: List<TextFinding>, val skipped: List<Pair<TextFinding, String>>)

/** Check text cannot do what was asked; the message is for the person. */
class TextCheckException(message: String) : Exception(message)

/**
 * Check text: a model reads the paragraphs that use tracked values, about 15 in a call, and proposes a rule for
 * each claim it finds. A paragraph is read again only when its text or its values changed. The program tests each
 * rule, and a person decides which are written into the manuscript. TypeScript: `rules/TextCheckService.ts`.
 *
 * Every method blocks and takes its turn after the others, so that none works on an old state. Call them from a
 * background thread: they run model calls, and [apply] writes on the EDT.
 */
@Service(Service.Level.PROJECT)
class TextCheckService(private val project: Project) {

    private class Located(val file: String, val text: String, val paragraph: CheckParagraph, val key: String)

    private val queue = ReentrantLock()

    private val rules get() = project.service<TextRuleService>()

    private fun root(): File = File(project.basePath ?: throw TextCheckException("This project has no base directory on disk."))

    private fun <T> exclusive(indicator: ProgressIndicator?, work: () -> T): T {
        while (!queue.tryLock(100, TimeUnit.MILLISECONDS)) indicator?.checkCanceled()
        try {
            return work()
        } finally {
            queue.unlock()
        }
    }

    /** Read what changed in [file] (relative to the project), or in the whole manuscript, and list every open finding. */
    fun check(file: String? = null, indicator: ProgressIndicator? = null): TextCheckReport = exclusive(indicator) {
        rules.refresh()
        val context = rules.context()
        val located = locate(context, file)
        val store = TextCheckStore(root())
        var state = store.read()
        val unread = located.filter { it.key !in state.read }.associateBy { it.key }.values.toList()
        var calls = 0
        var read = 0
        var unusable = 0
        val failures = LinkedHashSet<String>()
        if (unread.isNotEmpty()) {
            val run = jobRunner()
            val ids = context.ids.filter { context.lookup(it) is RuleValue.Value }
            val batches = TextCheck.batches(unread) { it.paragraph }
            val next = AtomicInteger()
            var done = 0
            val guard = Any()
            fun report() {
                indicator?.text = "Reading ${unread.size} paragraph${if (unread.size == 1) "" else "s"}"
                indicator?.text2 = "$done of ${batches.size} calls done"
            }
            report()
            fun work() {
                while (indicator?.isCanceled != true) {
                    val batch = batches.getOrNull(next.getAndIncrement()) ?: return
                    val paragraphs = batch.map { it.paragraph }
                    synchronized(guard) { calls++ }
                    val result = run(TextCheck.message(paragraphs, ids, context.lookup), indicator)
                    synchronized(guard) {
                        done++
                        report()
                        if (!result.succeeded) {
                            if (indicator?.isCanceled != true) {
                                failures.add(result.error?.trim()?.ifEmpty { null } ?: "The model call failed.")
                            }
                        } else {
                            val found = TextCheck.findings(replyOf(result), paragraphs, context.lookup)
                            unusable += found.unusable
                            read += batch.size
                            state = state.copy(read = state.read + batch.mapIndexed { i, l -> l.key to found.findings[i] })
                            // Written after each call, so that a cancelled check keeps what it paid for.
                            store.write(state)
                        }
                    }
                }
            }
            val application = ApplicationManager.getApplication()
            val workers = List(minOf(PARALLEL_CALLS, batches.size)) { application.executeOnPooledThread { work() } }
            for (worker in workers) {
                try {
                    worker.get()
                } catch (e: ExecutionException) {
                    throw e.cause ?: e
                }
            }
        }
        if (file == null) state = prune(store, state, located)
        TextCheckReport(open(located, state, context), located.size, read, calls, unusable, failures.toList())
    }

    /** The findings that wait for a decision, from what was read so far. No model call. */
    fun pending(): List<TextFinding> = exclusive(null) {
        rules.refresh()
        val context = rules.context()
        open(locate(context, null), TextCheckStore(root()).read(), context)
    }

    /** Write the rules of [findings] above their sentences and record them as accepted. A person has agreed to them. */
    fun apply(findings: List<TextFinding>): AppliedRules = exclusive(null) {
        val applied = mutableListOf<TextFinding>()
        val skipped = mutableListOf<Pair<TextFinding, String>>()
        val (withRule, bare) = findings.partition { it.rule.isNotEmpty() }
        bare.forEach { skipped += it to "It has no rule to write." }
        for ((file, here) in withRule.groupBy { it.file }) write(file, here, applied, skipped)
        if (applied.isNotEmpty()) {
            try {
                rules.accept { rule ->
                    applied.any { finding ->
                        finding.file == rule.file && finding.rule == rule.checked.canonical &&
                            rule.checked.comment.sentence?.let { RuleSentences.normalize(it.text) } == finding.sentence
                    }
                }
            } catch (e: RuleStoreException) {
                throw TextCheckException("The rules were written but not accepted. ${e.message}")
            }
        }
        AppliedRules(applied, skipped)
    }

    /** One write command for the rules of [file], then the document is saved. */
    private fun write(
        file: String,
        here: List<TextFinding>,
        applied: MutableList<TextFinding>,
        skipped: MutableList<Pair<TextFinding, String>>
    ) {
        val documents = FileDocumentManager.getInstance()
        val document = ReadAction.compute<com.intellij.openapi.editor.Document?, RuntimeException> {
            project.guessProjectDir()?.findFileByRelativePath(file)?.let { documents.getDocument(it) }
        }
        if (document == null) {
            here.forEach { skipped += it to "$file cannot be read." }
            return
        }
        val text = ReadAction.compute<String, RuntimeException> { document.text }
        val insertion = TextCheck.insert(text, here.map { RuleAt(it.sentence, it.rule) })
        var written = insertion.edits.isEmpty()
        if (!written) {
            onEdt {
                if (document.isWritable && document.text == text) {
                    WriteCommandAction.runWriteCommandAction(project, "Acadus: add text rules", null, {
                        insertion.edits.asReversed().forEach { document.replaceString(it.start, it.end, it.newText) }
                    })
                    documents.saveDocument(document)
                    written = true
                }
            }
        }
        here.forEachIndexed { i, finding ->
            if (written && insertion.placed[i]) applied += finding
            else skipped += finding to
                if (written) "The sentence changed since it was read." else "The file changed while the rules were written."
        }
    }

    private fun onEdt(block: () -> Unit) {
        val application = ApplicationManager.getApplication()
        if (application.isDispatchThread) block() else application.invokeAndWait(block, ModalityState.defaultModalityState())
    }

    /** Record that a person turned [findings] down, so that they are not proposed again. */
    fun dismiss(findings: List<TextFinding>) {
        if (findings.isEmpty()) return
        exclusive(null) {
            val store = TextCheckStore(root())
            val state = store.read()
            val added = findings.map { StoredFinding(it.sentence, it.rule, it.claim) }
                .filter { finding -> state.dismissed.none { same(it, finding) } }
            store.write(state.copy(dismissed = state.dismissed + added))
        }
    }

    private fun same(a: StoredFinding, b: StoredFinding) =
        a.sentence == b.sentence && a.rule == b.rule && (a.rule.isNotEmpty() || a.claim == b.claim)

    private fun locate(context: RuleContext, only: String?): List<Located> {
        val isValue = { id: String -> context.lookup(id) is RuleValue.Value }
        val wanted = only?.replace('\\', '/')?.removePrefix("./")
        var known = wanted == null
        val located = mutableListOf<Located>()
        for ((file, text) in rules.texts { wanted == null || it == wanted }) {
            known = true
            for (paragraph in TextCheck.paragraphs(text, isValue)) {
                located += Located(file, text, paragraph, TextCheck.paragraphKey(paragraph, context.lookup))
            }
        }
        if (!known) throw TextCheckException("$only is not a .tex file of this project.")
        return located
    }

    /** What the readings of the current paragraphs found, without what the text already states and what was turned down. */
    private fun open(located: List<Located>, state: TextCheckState, context: RuleContext): List<TextFinding> {
        val open = LinkedHashMap<String, TextFinding>()
        // A rule goes above the first of several equal sentences of a file, and counts as stated for all of them.
        val stated = located.flatMapTo(HashSet()) { l ->
            l.paragraph.sentences.flatMap { s -> s.rules.map { Triple(l.file, RuleSentences.normalize(s.text), it) } }
        }
        for (place in located) {
            for (finding in state.read[place.key].orEmpty()) {
                val sentence = place.paragraph.sentences.firstOrNull { RuleSentences.normalize(it.text) == finding.sentence }
                if (sentence == null || Triple(place.file, finding.sentence, finding.rule) in stated) continue
                if (state.dismissed.any { same(it, finding) }) continue
                val subject = finding.rule.ifEmpty { finding.claim }
                val id = "t" + sha256Hex(listOf(place.file, finding.sentence, subject).joinToString("\n").toByteArray(Charsets.UTF_8)).take(8)
                if (id in open) continue
                // A rule of an edited cache file that cannot be read is left out.
                val parsed = if (finding.rule.isEmpty()) null else try {
                    RuleParser.parse(finding.rule)
                } catch (_: RuleSyntaxException) {
                    continue
                }
                val values = parsed?.ids.orEmpty().joinToString(", ") { name ->
                    val value = context.lookup(name)
                    "$name is ${if (value is RuleValue.Value) jsTrim(value.raw) else "missing"}"
                }
                val verdict = when (val outcome = parsed?.let { RuleEvaluator.evaluate(it, context.lookup) }) {
                    null -> "unverified"
                    is RuleOutcome.CannotCheck -> RuleState.CANNOT_CHECK.wireName
                    is RuleOutcome.Tested -> (if (outcome.holds) RuleState.HOLDS else RuleState.BROKEN).wireName
                }
                open[id] = TextFinding(
                    id, place.file, RuleSentences.lineAt(place.text, sentence.start), finding.sentence, finding.rule,
                    finding.claim, verdict, values
                )
            }
        }
        return open.values.toList()
    }

    /** Forget the readings of paragraphs, and the decisions on sentences, that the manuscript does not have any more. */
    private fun prune(store: TextCheckStore, state: TextCheckState, located: List<Located>): TextCheckState {
        val keys = located.mapTo(HashSet()) { it.key }
        val sentences = located.flatMapTo(HashSet()) { l -> l.paragraph.sentences.map { RuleSentences.normalize(it.text) } }
        val next = TextCheckState(state.read.filterKeys { it in keys }, state.dismissed.filter { it.sentence in sentences })
        if (next.read.size == state.read.size && next.dismissed.size == state.dismissed.size) return state
        store.write(next)
        return next
    }

    private fun replyOf(result: AgentResult): List<CheckReplyFinding> =
        (result.parsed as JsonObject).getValue("findings").jsonArray.map { it.jsonObject }.map { entry ->
            fun field(name: String) = entry.getValue(name).jsonPrimitive.content
            CheckReplyFinding(field("sentence"), field("rule"), field("claim"))
        }

    /** A function that sends one message. Throws when the person switched the AI features off. */
    private fun jobRunner(): (String, ProgressIndicator?) -> AgentResult {
        if (AgentRoleResolver.rewriteBackend(project) == AiBackend.NONE) throw TextCheckException(AI_OFF)
        val template = PromptTemplates.load(PromptTemplates.TEXT_CHECK_SYSTEM)
        val agents = project.service<AgentService>()
        val executable = if (agents.resolve(AgentRole.TEXT_CHECK).engineId == AgentRoleResolver.FALLBACK_ENGINE) {
            project.service<AcadusConfig>().resolveClaudeCliPath(AcadusSettings.getInstance().state.claudeCliExecutablePath)
        } else {
            null
        }
        return { prompt, indicator ->
            agents.run(
                AgentJob(
                    role = AgentRole.TEXT_CHECK,
                    kind = AgentKind.COMPLETION,
                    prompt = prompt,
                    systemPrompt = template.text,
                    promptTemplate = template.ref,
                    output = AgentOutput.JsonSchema(TextCheck.SCHEMA),
                    limits = AgentLimits(timeoutMs = CALL_TIMEOUT_MS, maxOutputTokens = MAX_OUTPUT_TOKENS),
                    executable = executable
                ),
                indicator
            )
        }
    }

    private companion object {
        /** Model calls that run at the same time. */
        const val PARALLEL_CALLS = 3
        const val CALL_TIMEOUT_MS = 300_000L
        const val MAX_OUTPUT_TOKENS = 8000
        const val AI_OFF = "The AI rewrite backend is set to none, so no text is sent to a model."
    }
}
