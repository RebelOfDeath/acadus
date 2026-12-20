# Run format fixtures

Copied from acadus-exp's `fixtures/run-format/` (now `exp/` in this repository) at commit
`830f17cfa62580180d6bee45c10b84dc3f06c960`, the `main` HEAD when copied, which is also the last commit that changed them.
The specification is acadus-exp's `docs/agents/exp/run-format.md`, and the case formats are described in its
`fixtures/run-format/README.md`, quoted below. `generate.py` and `kotlin-check/` stay in acadus-exp: the
first rewrites these files from the reference implementation, the second is an earlier check of the version 1
parts that `RunFormatFixturesTest` now covers in full.

Do not edit these files here. To update them, regenerate in acadus-exp, copy the folders again, and put the
new commit above. `RunFormatFixturesTest` (src/test/kotlin/com/jetbrains/acadus/engine) runs every case.

| Folder or file | Case format |
|---|---|
| `fingerprint/*.json` | files, producer, environment identity, params, and seed in; the input paths, the version 2 and version 1 inputs hashes, output hashes, formatted values, and (with `run_started_ms`) the artifacts written since the start out |
| `values.json` | a file's content, a selector, and a format in; the extracted text and the formatted value out |
| `canonical-json.json` | JSON text in; its canonical JSON out |
| `git/*.json` | files, git setup, the script, and the own files in; `in_git`, `has_commit`, `dirty`, and `patch_hash` out |
| `records/*.json` | a version 1 or 2 record and its file name in; the record as version 2 written back, and the version read, out |
| `exports/*.json` | a record and a project name in; the exact `acadus-run/2` export or the refusal code out |
