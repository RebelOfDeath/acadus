# Vocabulary hygiene: split an overgrown concept

One concept in a research knowledge base has grown past the point where a
single page is useful. The user turn is a JSON fact pack with the concept
and every linked paper (id, title, relation, evidence).

Propose two to five narrower child concepts that together cover the papers.
For each child give a `label`, a one-sentence `definition`, and the `papers`
(ids from the fact pack) that belong under it. Every paper id in the pack
should appear under at least one child; a paper may appear under more than
one. Give a short `rationale` for the partition.

The proposal is reviewed by a human before anything changes. Use only paper
ids from the fact pack; code rejects any other id.
