# Run format fixtures

Shared cases for the run format. The files are copied unchanged from acadus-exp's `fixtures/run-format/`
(now `exp/` in this repository) at commit `830f17cfa62580180d6bee45c10b84dc3f06c960`, which is also the last
commit that changed them. The Kotlin plugin carries the same copy in `src/test/testData/run-format/`
(acadus-plugin at commit `d4e8d2c554e97595ad9cffeceaa1f28d2b5257ac`); the two copies were compared and are
identical. acadus-exp has no further cases: its `generate.py` and `kotlin-check/` are tools that stay there.

The specification is acadus-exp's `docs/agents/exp/run-format.md`. Do not edit these files. To update them, regenerate in
acadus-exp, copy the folders again, and put the new commit above.

| Folder or file | Case format |
|---|---|
| `fingerprint/*.json` | files, producer, environment identity, params, and seed in; the input paths, the version 2 and version 1 inputs hashes, output hashes, formatted values, and (with `run_started_ms`) the artifacts written since the start out |
| `values.json` | a file's content, a selector, and a format in; the extracted text and the formatted value out |
| `canonical-json.json` | JSON text in; its canonical JSON out |
| `git/*.json` | files, git setup, the script, and the own files in; `in_git`, `has_commit`, `dirty`, and `patch_hash` out |
| `records/*.json` | a version 1 or 2 record and its file name in; the record as version 2 written back, and the version read, out |
| `exports/*.json` | a record and a project name in; the exact `acadus-run/2` export or the refusal code out |

The full description of each case format is in acadus-exp's `fixtures/run-format/README.md`.

`packages/core/test/runformat/RunFormatFixtures.test.ts` runs every case. Cases that cannot pass are listed in
that test with the reason.
