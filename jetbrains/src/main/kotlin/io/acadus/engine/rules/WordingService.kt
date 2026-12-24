package io.acadus.engine.rules

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.agents.AgentResult
import io.acadus.agents.AgentRole
import io.acadus.agents.PromptTemplates
import io.acadus.model.ArtifactKind
import io.acadus.model.Binding
import io.acadus.model.ProposedRewrite
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * [rewrites] has one proposal per sentence, with its rules. Within a file the last one comes first, so that applying
 * one leaves the place of the next as it was. [failures] are sentences with a broken rule that got no proposal, as
 * `file:line: why`.
 */
data class SuggestedWording(val rewrites: List<ProposedRewrite>, val failures: List<String>, val calls: Int)

/**
 * Suggests new wording for sentences whose claims the values contradict, about 15 sentences in a model call. The
 * proposal replaces the sentence together with its broken rules, and the values make every rule in it true. A person
 * decides on each one. TypeScript: `rules/WordingService.ts`.
 *
 * Both methods block; call them from a background thread.
 */
@Service(Service.Level.PROJECT)
class WordingService(private val project: Project) {

    private class Item(val file: String, val line: Int, val sentence: SentenceToReword)

    private val rules get() = project.service<TextRuleService>()

    /** Proposals for the broken rules that [select] picks, or for all of them. */
    fun suggest(indicator: ProgressIndicator? = null, select: (LocatedRule) -> Boolean = { true }): SuggestedWording {
        rules.refresh()
        val context = rules.context()
        val items = rules.texts { true }.filter { "acadus:holds" in it.second }.flatMap { (file, text) ->
            Wording.sentences(text, RuleChecker.check(text, context)) { rule ->
                select(LocatedRule(file, RuleSentences.lineAt(text, rule.comment.commentStart), rule))
            }.asReversed().map { Item(file, RuleSentences.lineAt(text, it.sentence.start), it) }
        }
        if (items.isEmpty()) return SuggestedWording(emptyList(), emptyList(), 0)

        val send = ModelCall.create(project, AgentRole.REWRITE, PromptTemplates.TEXT_WORDING_SYSTEM, Wording.SCHEMA)
        val rewrites = mutableListOf<ProposedRewrite>()
        val failures = mutableListOf<String>()
        var calls = 0
        for (batch in items.chunked(Wording.BATCH)) {
            if (indicator?.isCanceled == true) break
            indicator?.text = "Rewording ${items.size} sentence${if (items.size == 1) "" else "s"}"
            calls++
            val result = send(Wording.message(batch.map { it.sentence }, context.ids, context.lookup), indicator)
            if (indicator?.isCanceled == true) break
            if (!result.succeeded) {
                val why = result.error?.trim()?.ifEmpty { null } ?: "The model call failed."
                failures += batch.map { "${it.file}:${it.line}: $why" }
                continue
            }
            val reply = replyOf(result)
            batch.forEachIndexed { i, item ->
                when (val reworded = Wording.rewording(item.sentence, reply.firstOrNull { it.sentence == i + 1 }, context)) {
                    is Reworded.Refused -> failures += "${item.file}:${item.line}: ${reworded.reason}"
                    is Reworded.Text -> rewrites += rewrite(item, reworded.text)
                }
            }
        }
        return SuggestedWording(rewrites, failures, calls)
    }

    private fun rewrite(item: Item, text: String): ProposedRewrite {
        val sentence = item.sentence
        val id = sentence.rules.filter { it.state == RuleState.BROKEN }.flatMap { it.ids }.firstOrNull().orEmpty()
        return ProposedRewrite(
            binding = Binding(id, item.file, sentence.start, sentence.end, ArtifactKind.VALUE),
            originalSentence = sentence.text,
            proposedSentence = text,
            sentenceStartOffset = sentence.start,
            sentenceEndOffset = sentence.end
        )
    }

    private fun replyOf(result: AgentResult): List<WordingReply> =
        (result.parsed as JsonObject).getValue("rewrites").jsonArray.map { it.jsonObject }.map { entry ->
            WordingReply(
                entry.getValue("sentence").jsonPrimitive.int,
                entry.getValue("text").jsonPrimitive.content,
                entry.getValue("rules").jsonArray.map { it.jsonPrimitive.content }
            )
        }

    /**
     * Record the rules of a proposal as accepted, after a person approved it and it was written. They saw the sentence
     * and its rules side by side. Does nothing for a rewrite without rules. Throws [RuleStoreException] when
     * `.acadus/rules.json` cannot be read.
     */
    fun acceptRulesOf(rewrite: ProposedRewrite) {
        val approved = RuleSentences.findRules(rewrite.proposedSentence).mapNotNull { comment ->
            val sentence = comment.sentence ?: return@mapNotNull null
            val canonical = try {
                RuleParser.parse(comment.rule).canonical
            } catch (_: RuleSyntaxException) {
                return@mapNotNull null
            }
            canonical to RuleSentences.normalize(sentence.text)
        }.toSet()
        if (approved.isEmpty()) return
        rules.accept { rule ->
            val sentence = rule.checked.comment.sentence ?: return@accept false
            rule.file == rewrite.manuscriptPath &&
                (rule.checked.canonical to RuleSentences.normalize(sentence.text)) in approved
        }
    }
}
