package com.jetbrains.acadus.agents

/**
 * The instruction that asks an engine with no schema-constrained output to answer in JSON anyway.
 * [AgentService] validates the reply against the schema whatever the engine did.
 */
internal object SchemaPrompt {

    fun instruction(job: AgentJob): String? {
        val output = job.output as? AgentOutput.JsonSchema ?: return null
        return "Reply with one JSON value, and nothing else, that satisfies this JSON Schema:\n${output.schema}"
    }

    /** [text] followed by the instruction, or [text] alone when the job has no schema. */
    fun append(text: String?, job: AgentJob): String? {
        val instruction = instruction(job) ?: return text
        return if (text.isNullOrBlank()) instruction else "$text\n\n$instruction"
    }
}
