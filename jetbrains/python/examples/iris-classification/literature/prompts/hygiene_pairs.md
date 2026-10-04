# Vocabulary hygiene: duplicate review

The user turn is a JSON fact pack of concept pairs from a research knowledge
base's registry that look alike, either by label similarity or because many
of the same papers link to both. Each pair gives both concepts' slug, label,
aliases, definition, parents, paper count, and the number of shared papers.

For each pair, return a verdict:

- `same`: the two name one concept; they should merge. Set `parent` to null.
- `parent-child`: one is a narrower case of the other. Set `parent` to the
  slug of the broader one.
- `distinct`: they are different concepts that happen to look alike or
  co-occur. Set `parent` to null.

Give a one-sentence `rationale`. Use only slugs from the fact pack. Each
verdict other than `distinct` files a proposal for a human to review.
