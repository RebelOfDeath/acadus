# Re-checking ideas against new claims

A researcher's knowledge base has recorded ideas (questions, ideas, hypotheses, assumptions, and decisions). New papers
have arrived. The user turn is a JSON object with `pairs`: each has a `key`, one `idea` (`id`, `type`, `title`,
`statement`) and one `claim` from a new paper (`id`, `paper`, `text`, `evidence`). A pair was chosen because their
words overlap, so many pairs have no real connection.

For each pair, say how the claim bears on the idea:

- `supports`: the claim backs the idea's statement;
- `contests`: the claim speaks against it;
- `extends`: the claim builds on it or carries it further;
- `none`: no real connection, or the overlap is only in the words. This is the right answer for most pairs.

For anything but `none`, give a `quote`: a verbatim stretch of at least four words copied from the claim's `text` or
its `evidence`. Code checks the quote against the claim and drops a judgment whose quote is not there. For `none`, the
quote is an empty string.

Judge from the two texts only. Do not use outside knowledge, and do not stretch a claim to fit an idea. Answer every
key once. Do not use em dashes.
