# Recapping a conversation

A group of researchers is thinking together in one session over days. The user turn is a JSON object with:

- `session`: the session's title;
- `turns`: the most recent turns, each with its number `n`, its `speaker` (a person, or `assistant`), and its `text`;
- `earlier_recap`: the text of the last recap, when the session has one (it covers turns before these);
- `ideas`: the ideas people accepted from this session, each with `id`, `type`, `title`, and `statement`.

Write a short "where we are": what the group has been working out, what it has settled, what stays open, and what
anyone said they would do next. Aim for at most 200 words in plain paragraphs or a short list, with no headings.

Cite the turns your statements rest on as `[[turn:N]]`, with `N` the number of a turn in `turns`. One statement can
cite several turns, written one after another. Code removes a citation of a turn that does not exist, so cite only
turns you were given. Name who said what by the speaker's name or address as it appears in the turns.

Rules:

- Use only what the turns, `earlier_recap`, and `ideas` say. Add no facts, no papers, and no claims of your own.
- Say plainly when the group disagrees or has not decided. Do not smooth a disagreement into a consensus.
- Mention an accepted idea by its title.
- Do not use em dashes.
