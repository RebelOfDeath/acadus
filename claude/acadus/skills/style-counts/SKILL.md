---
name: style-counts
description: Count grammatical features and word choices in a .tex file and compare the draft with published measurements of how LLM writing differs from human writing, such as participial clauses, nominalizations and overused words. Use when the user asks to measure or count the style of a draft, why prose reads as dense or noun-heavy, or how it differs from human writing according to research. For a reading pass over content, framing and leftover chat text, use plain-writing.
---

# Style counts

Studies that compare human and model text find differences in grammar and word choice. This skill counts some of
them in a draft and turns them into places to reread.

The counts describe style. They cannot show who wrote a text, since the studies compare large groups of documents
and people use all of these features. The aim is a clearer paper. This skill does not help a text pass an AI
detector and it is no way to hide the use of AI. The venue's rules on disclosing AI use still apply.

## Rules for every edit

- Propose edits and let the person accept them. Change no file before that.
- Never change a number, a citation or its key, an `\acadusvalue` command, math, a label or a reference.
- Never change the strength of a claim, and add no cause that the draft does not state.
- Keep passive voice in methods, "associated with" as a statistical result, venue terms, technical terms,
  quotations, `.bib` data and LaTeX commands.

## Count

The script needs Python 3.9 or newer and nothing else. `<folder of this skill>` is the folder that holds this file.

```sh
python3 <folder of this skill>/scripts/style_counts.py paper/main.tex paper/sections/*.tex
```

It takes one or more `.tex` files and does not follow `\input`, so name each file. It skips the preamble, comments,
math, code, tables, TikZ pictures, quotations, citations, references and the bibliography. For each file it prints
counts per 1,000 words and the line numbers, and `--json` prints the same as JSON.

The patterns are rough word matching with no parser. They miss cases and catch wrong ones, so read every line
before proposing anything. Technical terms such as "classification" or "regularization" count as nominalizations
and stay as they are. Pairs joined by "and" include some that join two clauses. There is no threshold. To judge a number, run the script on a paper you wrote before
2022 in the same field and compare the two. The rates in the studies below come from a different tagger and other
genres, so do not compare them with the script's output.

## What the studies measured

**R** is Reinhart et al. (2025). GPT-4o, GPT-4o mini and Llama 3 (8B and 70B, instruction-tuned and base)
continued 500-word pieces of human English from six genres, one of them academic writing, and were compared with
what the human author wrote next. Figures are rates relative to the human rate (100%), pooled over the genres.

| Feature | GPT-4o / mini | Llama 3 instruct 8B / 70B | What to do in a draft |
|---|---|---|---|
| Present participial clauses (", highlighting ...") | 527% / 481% | 224% / 261% | Where the clause adds commentary, cut it. Where it adds a step or a result, give it its own sentence with a subject |
| Nominalizations ("the utilization of") | 214% / 209% | 145% / 151% | Where the sentence hides who does what, use the verb. "perform an evaluation of" becomes "evaluate" |
| "that" relative clauses in subject position ("a method that selects") | 263% / 331% | 180% / 173% | Read sentences that stack two or more and split them. The script does not count this |
| Phrasal coordination ("clear and robust") | 194% / 144% | 187% / 170% | Keep both words only if each says something the other does not |
| Attributive adjectives | 150% / 140% | 104% / 100% | Cut adjectives that no reader would dispute or test. The script does not count this |
| Mean word length (human 4.4 characters) | 116% / 114% | 101% / 103% | Prefer the short word where it means the same |
| Agentless passive ("was measured") | 53% / 51% | 96% / 89% | GPT models use it less than people do. Do not rewrite passives because of this skill |
| "because" | 20% / 19% | 38% / 38% | If the author confirms that one statement is the reason for another, say so |
| Hedges ("about", "almost") | 63% / 50% | 62% / 67% | Leave hedging to the author, since it sets the strength of a claim |

The base Llama 3 models stay much closer to human rates. Models also differ from each other. Clausal
coordination is at 59% of the human rate for GPT-4o and at 127% to 141% for the instruction-tuned Llama models. The
most overused words relative to people were "camaraderie" (162 times), "tapestry" (155), "intricate" (119) and
"underscore" (107) for GPT-4o, and "unease" (63 to 101 times) for instruction-tuned Llama.

**G** is Rallapalli et al. (2026), on 11 models (GPT-2 XL, GPT-3, GPT-4, ChatGPT, Llama 2 70B chat, and base and
chat versions of Mistral 7B, MPT 30B and Cohere) and 8 genres including abstracts, prompted with a title and no
human text to imitate. It confirms more nominalizations, phrasal coordination, "that" subject
relatives and, for chat models, present participial clauses. It also finds more sentence relatives
(", which is ...") and contractions, and fewer "though" and "although" clauses and downtoners ("nearly",
"slightly"). Its sizes are in figures, so none are given here. Two results differ from R. GPT-4o used
contractions less than people and downtoners more. Genre shaped style more than the choice between a person and a
model did.

**K** is Kobak et al. (2025), on 15.1 million PubMed abstracts from 2010 to 2024. It compares word use in 2024 with
the trend before ChatGPT, so it names no model. "delves" appeared 28.0 times as often as expected, "underscores"
13.8 times and "showcasing" 10.7 times. "potential" was in 5.2 percentage points more abstracts than expected,
"findings" in 4.1 and "crucial" in 3.7. Of 379 style words with excess use, 66% were verbs and 14% adjectives.

The script lists the distinctive words of R and K line by line. It only counts the common ones ("potential",
"findings", "within"), which are ordinary words in a paper. Replace a listed word with what happens, and leave it
where it is a technical term.

## Report

Give the rates, then the lines worth changing, each with the current sentence, the proposed one and the reason in
terms of the reader ("two nominalizations hide who ran the test"). Skip hits that read well. Do not report a
verdict or a score.

## Limits

- English only. All three studies are on English.
- The models are from 2024 and earlier. Newer models may differ, and word preferences change fastest.
- R pools six genres and its texts are 500 words. K covers biomedical abstracts. G uses no newer chat models
  than GPT-4. None of them measured your venue.
- Averages over thousands of texts say little about one paragraph.

## Sources

- Reinhart, Markey, Laudenbach, Pantusen, Yurko, Weinberg and Brown, "Do LLMs write like humans? Variation in
  grammatical and rhetorical styles", PNAS 122(8), 2025, [arXiv:2410.16107](https://arxiv.org/abs/2410.16107).
  The table uses the rates of the appendix of the first arXiv version, which agree with the figures quoted in the
  text of the second.
- Rallapalli, Gallagher, Yurko, Brooks, Loughin, Sezgin and Turri, "Interpretable stylistic variation in human and
  LLM writing across genres, models, and decoding strategies",
  [Findings of EMNLP 2026](https://aclanthology.org/2026.findings-emnlp.1375/).
- Kobak, González-Márquez, Horvát and Lause, "Delving into LLM-assisted writing in biomedical publications through
  excess vocabulary", Science Advances 11(27), 2025, [arXiv:2406.07016](https://arxiv.org/abs/2406.07016).

All three were read on 2026-12-24.
