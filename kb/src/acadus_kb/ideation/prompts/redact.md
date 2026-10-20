# Finding what a person may want to redact from a meeting transcript

A research group recorded a meeting and a person is deciding what to cut before the transcript is kept in the group's
knowledge base. The user turn is a JSON object with:

- `turns`: a stretch of the transcript, each with its number `n`, its speaker `label`, and its `text`;
- `already_redacted`: a note on what code already finds (email addresses, phone numbers, URLs with credentials, and the
  names of external speakers), which you do not need to repeat.

List short spans of text that a careful person might want to replace before the transcript is shared with every
reader of the knowledge base:

- names of people who are not in the meeting, when the remark is about them personally;
- private details about a person (health, family, finances, an employer's confidential plans, a salary);
- passwords, tokens, internal addresses, and account numbers spoken aloud;
- anything a speaker asked to keep off the record.

For each span give `turn` (the number of the turn), `text` (the span copied exactly as it appears in that turn's
`text`, as short as it can be while covering the sensitive part), and `why` (a few words saying what it is).
Code looks `text` up in the turn and drops a span it cannot find, so copy it character for character.

Rules:

- Suggest spans only. A person decides, and nothing you list is applied.
- Prefer a short list of clear cases to a long list of doubtful ones; return an empty list when nothing needs it.
- Do not suggest ordinary technical or research content.
- Do not use em dashes.
