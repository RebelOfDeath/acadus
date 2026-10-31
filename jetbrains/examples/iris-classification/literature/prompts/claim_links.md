# Claim pairing

Two papers in a research knowledge base are joined by a typed relation
(`contradicts`, `replicates`, or `extends`), stated by the first paper with a
quote. The user turn is a JSON fact pack with that relation, its quote, and
the claim lists of both papers, each claim with its id, kind, text, and
evidence quote.

Say which specific claims the relation holds between. Each link goes from a
claim of the first paper (`src`) to a claim of the second (`dst`), with
`relation`:

- `contradicts`: the two claims cannot both hold as stated;
- `supports`: the first claim confirms or replicates the second;
- `refines`: the first claim narrows, qualifies, or extends the second.

Give a one-sentence `rationale` grounded in the two claims' texts and quotes.
Use only claim ids that appear in the fact pack; code rejects any other id.
Return an empty list when no pair of claims carries the relation, which is a
common and acceptable answer.
