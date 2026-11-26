# Trajectory fixtures

`kb-trajectory-recorded.json` is the output of `acadus-kb -q ideation trajectory idea-depth-helps-j2mxzq`, and
`kb-result-show-recorded.json` of `acadus-kb -q ideation result show result-depth-4-wins-g5jmba`, recorded from acadus-kb at
commit 2ed7d78 on a scratch knowledge base (the golden knowledge base of acadus-kb's tests, one idea, one grounding entry on
`hopper2024firstreader-si3ykn#c1`) and a scratch project with a real acadus-exp 0.2.0 run of a 2x2 experiment with two seeds.
Never edit them; tests that need the other event kinds (`session`, `related-idea`, `code`, `status`) add events built from the
shapes in acadus-kb's `ideation/trajectory.py`.
