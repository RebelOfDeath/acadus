---
name: plain-writing
description: Read a research paper or other prose for the patterns that make it sound generic or written by a chatbot, such as inflated importance, unsourced attributions, trailing -ing commentary, not-only-but-also framing, lists of three and leftover chat text, and propose clearer wording. Use while drafting or editing prose, when the user says a text sounds generic, inflated or AI-written, or before submission. This is a reading pass. To count grammatical features and word use in a .tex file against published measurements, use style-counts.
---

# Plain writing

This skill is a reading pass over a draft. It finds sentences that sound fluent and say little, and proposes
what to write in their place.

The patterns come from the Wikipedia page
[Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing), a field guide by
WikiProject AI Cleanup, read on 2026-12-24 (Wikipedia text is under CC BY-SA 4.0). The page is about encyclopedia
articles. The descriptions here are rewritten and adapted to research papers, and the examples are new.

People write these patterns too, so a hit is a reason to reread a sentence. It says nothing about who wrote it.
The aim is a clearer paper. This skill does not help a text pass an AI detector and it is no way to hide the use
of AI. The venue's rules on disclosing AI use still apply.

## Rules for every edit

- Propose edits and let the person accept them. Change no file before that.
- Never change a number, a citation or its key, an `\acadusvalue` command, math, a label or a reference.
- Never change the strength of a claim. "may reduce" stays "may reduce". If a claim looks too strong or too weak
  for its evidence, say so and leave the sentence.
- When a better sentence needs a fact that the draft does not have (which dataset, which paper, how large the
  effect), ask for it. Do not supply one.
- Leave these as they are: passive voice in methods, "associated with" as a statistical result, terms and section
  headings the venue requires, defined technical terms ("robust regression", "significant at the 5% level"),
  text the venue's template prescribes, quotations, `.bib` data and LaTeX commands.

## Order of work

Read the file the person names, or the root `.tex` file and everything it inputs, including the abstract, captions
and footnotes. Where a number is a macro such as `\acadusvalue{acc}`, look up its value if the sentence depends on
it, and keep the macro. Read the whole section before marking anything. Fix content first, since a sentence with nothing to say cannot be
repaired by changing its words. Then sentence patterns, then wording, then leftovers.

## Content

| Look for | Why it weakens a paper | Write instead |
|---|---|---|
| Importance added to a fact: "plays a pivotal role", "marks a shift", "in the evolving landscape of" | The reader gets a verdict and no evidence | The fact itself, and who depends on it if a source says so. "Grid search is a cornerstone of modern tuning" becomes "Grid search evaluates every combination in a fixed set", or is cut |
| A closing `-ing` clause that interprets: ", highlighting the value of ...", ", underscoring the need for ..." | An interpretation arrives without an argument | Stop the sentence at the result. If the interpretation matters, give it its own sentence with its reason |
| Attribution without a source: "researchers argue", "prior work has shown", one citation presented as "many studies" | Nobody can check it | The authors and their finding, with the citation the draft already has. Otherwise ask for the source |
| A vague link: "is linked to", "is connected with", "in association with" | The relation is unknown: cause, part, use or correlation | The relation: "A is trained on B", "A is a subset of B" |
| Stock ending: "Despite these results, challenges remain", "future work could explore many directions" | It fits any paper | The specific limitation and what it affects, or the next experiment |
| Praise in place of comparison: "powerful", "comprehensive", "seamless", "groundbreaking" | It cannot be tested | What the method does, or the measured difference |
| Where a work appeared or how much it was noticed: "widely cited", "published at a leading venue" | It replaces what the work found | The finding |
| Defensive disclaimers: "details are limited", "this should be read as X and not as Y", "this does not by itself establish Z" | They guard against claims the paper never made | State what was measured. Keep every real limitation, once, where it applies |

## Sentence patterns

- Negate, then correct: "not only X but also Y", "it is not X, it is Y", "Y rather than X". State Y. Keep the
  contrast when readers really do hold X and the draft shows that.
- Threes by habit: "fast, reliable and scalable". Count what is there. Two items or five are fine.
- Avoiding "is" and "has": "serves as", "stands as", "represents", "features", "boasts". Write "is" or "has".
- Rotating synonyms: "the model", then "the system", then "the framework" for one object. A paper uses one term
  for one thing.
- Closing summaries: a paragraph that ends by repeating itself after "Overall," or "In summary,". Cut it.
- Commentary about importance: "it is important to note that". Cut it and keep the rest.

## Words

The page lists words that rose sharply in chatbot text: additionally, align with, bolster, crucial, delve,
emphasize, enduring, enhance, foster, garner, highlight (as a verb), interplay, intricate, landscape (figurative),
meticulous, pivotal, showcase, tapestry, testament, underscore, valuable, vibrant. The set changes with model
generations. One of them in a paragraph means little. Several together mean the sentence is worth rewriting.

Replace the word with what happens. "This underscores the efficacy of our approach" becomes the result it refers
to. A synonym from the same register leaves the sentence as empty as before.

The page also notes that human writers more often use the plain verb ("used", "wrote", "tried") and definite
statements ("is the only", "was the first") where the evidence supports them.

## Leftovers and markup

Search the source, including comments, for:

- replies meant for the person who asked: "Certainly", "Here is a revised version", "I hope this helps",
  "Would you like me to", and statements about a training cutoff,
- unfilled placeholders: "[Author Name]", "INSERT", "XX.X%", "2025-XX-XX",
- Markdown in LaTeX: `**bold**`, `## Heading`, backticks, `[text](url)`,
- comments that are notes from a drafting tool: "% verify before submitting",
- tracking parameters in URLs such as `utm_source=chatgpt.com` (report those in a `.bib` file, do not edit it),
- bold phrases scattered through prose, and lists whose items each start with a bold label,
- headings in title case where the venue's template uses sentence case.

A reference that looks invented, or whose DOI leads elsewhere, is the most serious problem on the page. Check the
bibliography with the `citations` skill. Also read whether a real reference says what the sentence claims.

## Report

List the findings in the order they appear. For each give the file and line, the pattern, the current sentence and
the proposed one, or the question the person has to answer. Say which passages you left alone on purpose. If the
draft is fine, say so. Do not give a score or a judgement on whether text was written by AI.
