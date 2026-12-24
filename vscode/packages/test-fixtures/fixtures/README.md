# Fixtures

Each folder here is a small project that tests copy into a temporary directory before use. Tests never
work on these folders in place.

Fixtures copied from acadus-exp or acadus-kb are never edited; each such folder names its source commit
in its own README.

- `tiny-project`: a minimal Acadus project (manifest, one producer script, one manuscript file) that the
  extension integration test opens.
- `text-rules/wording-cases.json`: the shared cases of suggested wording (the message, the reply, the new text or why it is refused).
- `comments/cases.json`: the shared cases of comments on the manuscript (state of a thread, which files are read, where
  a comment's text is, links, author names). The core and the JetBrains plugin both run them.
- `text-rules/check-cases.json`: the shared cases of Check text (paragraphs and their keys, the message, the reply, where a rule is written).
- `text-rules/cases.json`: the shared cases of the text rules (language, sentences, states, accepted rules file).
  The core and the JetBrains plugin both run them, so change it together with both implementations.
- `pycharm-ide`: the `.idea` settings files of the example projects of the PyCharm plugin, copied unchanged,
  for the tests of the settings import. Its README names the source commit.
- `pycharm-project`: `tiny-project` plus hand-extended `.idea` files with non-default values, which the
  import integration suite opens. Its README lists what was added by hand.
