---
title: Text rules
order: 165
description: The acadus:holds comments that state what a sentence claims about its values, with the language, the states, the accepted rules file, where results show and the agent tools.
section: Manuscript
---

A text rule states a relation between tracked values that a sentence of the manuscript claims. It is a LaTeX comment on the line above the sentence:

```latex
% acadus:holds mistral_alpha < qwen_alpha
% acadus:holds mistral_alpha < llama_alpha
Mistral had the lowest alpha (\acadusvalue{mistral_alpha}).
```

Acadus tests every rule against the result files after each regenerate or propagate, and while you edit. Testing reads files and compares numbers. It calls no model. A sentence that only reports a number needs no rule, since `\acadusvalue` keeps the number current.

## The language

A rule is one comparison, or several joined with `and`, `or` and `not`.

| Element | Meaning |
|---|---|
| `a < b`, `<=`, `>`, `>=`, `==`, `!=` | Comparison. One per pair: write `a < b and b < c`, since `a < b < c` is refused |
| `a ~ b within 0.02` | The absolute difference of `a` and `b` is at most 0.02 |
| `and`, `or`, `not`, `( )` | Logic. `not` binds tightest, then `and`, then `or` |
| `+ - * /`, unary `-`, `( )` | Arithmetic on numbers |
| `min(a, b, ...)`, `max(a, b, ...)` | The smallest and largest argument |
| `0.5`, `12`, `1e-3` | Numbers. A percentage is written as the number in the result file, without `%` |
| `mistral_alpha` | The id of a value artifact in the manifest |

The words `and`, `or`, `not` and `within` are reserved. There are no variables, loops or functions of your own. A rule names at least one value and has at most 2000 characters.

Examples for common claims:

| Sentence | Rule |
|---|---|
| Most papers propose a tool | `tool_papers > all_papers / 2` |
| Python, Java and Rust lead | `min(python, java, rust) > max(go, c, other)` |
| Both models perform about the same | `acc_a ~ acc_b within 0.01` |
| Accuracy improved by more than 5 points | `acc_new - acc_old > 0.05` |

Rules use the raw extracted value, before the display format, so `.1%` in the manifest does not matter. Arithmetic is exact (fractions of whole numbers, not floating point), so both IDEs give the same answer at a boundary. When two compared values differ but print the same, the rule gets a warning, because a reader sees two equal numbers next to a claim that they differ.

## Placement

- A rule stands on a line of its own. Several rules may stand above one sentence. Other comments and blank lines may stand between them and the sentence.
- The sentence starts at the first text after the comment. It ends at `.`, `!` or `?` before a space, at a blank line, at a line that starts with a block command such as `\item`, `\begin`, `\end` or `\section`, at the next rule, or at a line that ends with `\\`. An abbreviation such as `e.g.` or `Fig.`, or a lower-case letter after the period, does not end it.
- Text in verbatim environments is skipped.

## States

| State | Meaning | Shown in the editor as |
|---|---|---|
| `holds` | The values agree and a person accepted the rule for this sentence | Nothing |
| `broken` | The values contradict the rule | Warning with the values |
| `cannot_check` | An id is unknown or a figure, a value is missing or not a number, a division by zero, or no sentence follows. Never counted as passed | Warning with the reason |
| `needs_review` | The rule holds, and either nobody accepted it or its sentence changed since | Hint with a quick fix |
| `invalid` | The rule cannot be read, or stands after text on its line | Warning from the position of the error |

A rule that is broken stays `broken` when its sentence also changed, and the message says both. A change of white space, line breaks or comments does not count as a change of the sentence.

## Accepting a rule

A rule and its sentence say the same thing only if a person has read both, so a new rule waits for a review. Accept rules in one of these ways:

- the quick fix **Accept Rule** on the comment,
- the command **Review Text Rules** (`acadus.reviewRules` in VS Code, `Acadus.ReviewTextRules` in PyCharm), which lists every rule to review with its sentence,
- the tool `acadus_accept_rules`, after the person agreed.

Accepted rules are kept in `.acadus/rules.json`, which is committed:

```json
{
  "schema": "acadus-rules/1",
  "accepted": [
    {"rule":"mistral_alpha < qwen_alpha","sentence":"sha256:..."}
  ]
}
```

`rule` is the rule with regular spacing (`a < min(b, c)`) and `sentence` the SHA-256 of the sentence without comments and with single spaces. The file is sorted and holds one entry per line, so git merges it by line. Moving a sentence to another place or file keeps its entry. Accepting a rule drops the entries of the same rule whose sentence no longer exists. A file that cannot be read (a merge conflict, another schema) counts as no accepted rules, is reported, and is never overwritten.

## Check text

**Check Text** has a model find the claims in text that has no rules yet. Run it from the button above a `.tex` file (that file), from the Acadus menu or the command palette (`acadus.checkText` in VS Code, `Acadus.CheckText` in PyCharm; the whole manuscript), or with the tool `acadus_check_text`.

1. Acadus collects the paragraphs that use `\acadusvalue` with a known value, splits them into numbered sentences, and sends about 15 paragraphs (at most 30,000 characters) in a call, up to 3 calls at a time. A call also holds the ids and current values of the project, up to 300, and the rules a sentence already has.
2. The model answers with a rule and a short description for each claim it finds, as JSON that is checked against a schema. It decides nothing about truth: Acadus reads and tests every rule. A rule that cannot be read or names an unknown value is dropped and counted.
3. You see each proposed rule with its sentence, first those that do not hold now. Tick the rules that say what their sentences claim. Acadus writes them as comments above the sentences and records them as accepted. The rules you leave unticked are not proposed again for the same sentence. Closing the list decides nothing.
4. A claim that the model calls false and that no rule can state is listed in a warning. This is the model's opinion only (`unverified`).

When a sentence starts in the middle of a line, the line is broken before it, since a rule needs a line of its own. The typeset text stays the same.

A paragraph is read once. It is read again when its text or a value it uses changed; comments, line breaks and added rules do not count. What was read and found is kept in `.acadus/text-check.json`, which is git-ignored and safe to delete.

The jobs have the role `text-check` ([Agents](../ide/agents.md)). Without an engine or model of its own the role follows the AI rewrite backend and its Claude CLI model. With the backend `none`, which is the default of `acadus mcp`, nothing is sent and the check fails with a message; an agent in Claude Code or Codex reads the text itself and writes the rules, as the `acadus` skill describes.

The setting **Find claims in the text** (`acadus.rules.findClaims`) is `on-request` by default. With `automatic` Acadus also checks a `.tex` file 3 seconds after you save it and tells you about new findings in one notification. Nothing is written without your approval.

## Suggested wording

A model can propose new wording for a sentence whose rule is broken. It runs when you ask for it: the quick fix **Suggest Wording** on a broken rule, the button of the same name in the notification after a run, the command **Suggest Wording for Broken Claims** (`acadus.suggestWording` in VS Code, `Acadus.SuggestWording` in PyCharm), or the tool `acadus_suggest_wording`.

1. Acadus sends about 15 sentences in a call, as a job of the role `rewrite` with the prompt template `text-wording.system`. A sentence comes with its paragraph, the rules that are false now, the rules that still hold, and the current values (at most 300).
2. The model answers with the corrected sentence and the rules that state its new claims, as JSON.
3. Acadus tests the answer. A proposal is refused when a rule in it does not hold or cannot be tested, when it uses an unknown value, types a number into the text, adds a command, changes a citation or a reference, or is more than one sentence. A sentence with a comment inside is left to you. Each sentence without a proposal is named with the reason.
4. You see the old and the new sentence, each with its rules, and approve or reject it as any other [rewrite](rewrites.md#review). Approving writes the sentence, replaces the broken rules by the new ones and records these as accepted. Rules that still hold stay.

The tests cover the rules and the form of the sentence. Whether the words say what the rules say is for you to judge.

The setting **When new values break a claim** (`acadus.rules.onBroken`) is `flag` by default: a run marks the broken claims and calls no model. With `suggest` the wording is asked for right after a run that breaks a claim, and the review opens. For agents, the proposals of such a run are in `proposedRewrites`. With the backend `none` nothing is sent.

Proposals that an agent applies with `acadus_apply_rewrite` leave the new rules in the state `needs_review`, until `acadus_accept_rules` records the person's agreement.

## Where results show

- **Editors.** Warnings and hints on the comments in open `.tex` files. After a run that succeeded, one notification lists up to five broken claims, with **Show** to open the first and **Suggest Wording**.
- **Terminal.** `acadus status` prints the rules that do not hold with the reason, `--json` has them in `rules`, and `--check` exits with 1 for any rule in a state other than `holds`. `acadus regenerate` ends with the rules that are broken or cannot be tested.
- **Agents.** `acadus_check_rules` lists every rule with its state, `acadus_status` counts them in `textRules`, and the report of a regeneration lists the broken, untestable and unreadable ones in `ruleProblems`. See [../ide/mcp-tools.md](../ide/mcp-tools.md#text-rules).

## Implementation

The core is in `vscode/packages/core/src/rules/` and `jetbrains/src/main/kotlin/io/acadus/engine/rules/`. Both run the cases of `cases.json`, `check-cases.json` and `wording-cases.json` in `vscode/packages/test-fixtures/fixtures/text-rules/`, so a change of the language changes that file and both implementations together.
