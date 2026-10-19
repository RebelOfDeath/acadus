# Extracting ideas from a turn of a conversation

A researcher is thinking out loud with an assistant. The user turn is a JSON object with:

- `new_turn`: the researcher's newest turn, with its number `n`;
- `earlier_turns`: up to four turns before it, numbered, for context;
- `reply`: the assistant's reply to the new turn, which may cite records of the knowledge base;
- `existing_ideas`: ideas already recorded from this session, each with `id`, `type`, `title`, and `statement`;
- `pending_suggestions`: items already suggested from this session and not yet decided;
- `dropped_suggestions`: items the researcher turned down earlier in this session (`type`, `label`, `statement`); do not suggest them again, in these words or others;
- `fact_pack`: the knowledge base records you may ground on, each with `target`, `layer`, `kind`, `label`, and
  `texts` (the only texts a quote may come from).

Find the items the researcher stated in the new turn. An item is one of five types:

- `question`: something the researcher wants answered;
- `idea`: something they might try or build;
- `hypothesis`: a claim they could test;
- `assumption`: something they take as given;
- `decision`: something they have settled.

For each item give a short `label` (one line, no more than eight words), a `statement` that stays close to the
researcher's own words and adds nothing they did not say, and `turns`, the numbers of the researcher's turns it comes
from (the new turn, and an earlier researcher turn only when the item needs it).

Add `grounding` for an item only when a record of the fact pack bears on it. Each entry names the `target`, `layer`, and
`kind` exactly as the fact pack gives them, a `relation` (`supports`: the record backs the item; `contests`: it
speaks against it; `extends`: it builds on it or goes further; `about`: it is the topic), and a `quote`: a verbatim
stretch of at least four words, copied from one of that record's `texts`. Code checks every quote against the
record, and drops an entry whose target is not in the fact pack or whose quote is not there. Use an empty list when
nothing fits; an item without grounding is a normal result.

Rules:

- Skip small talk, requests to the assistant, and anything the researcher only asked the assistant to say.
- Do not repeat an item that is already in `existing_ideas`, `pending_suggestions`, or `dropped_suggestions`.
- Cite only turns of the researcher. Never cite the assistant's turns.
- Return an empty `items` list when the new turn holds nothing to record. That is common.
- Do not use em dashes.
