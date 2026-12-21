# Environment identity fixtures

`cases.json` holds the environment identity strings that acadus-exp records for a producer of the `r`, `julia`,
`matlab`, `octave` and `stata` kinds, and for a `command` producer with a `toolchain`, in a bare (non-container)
environment. The VS Code extension and the JetBrains plugin compute the same strings for the inputs hash of their
own fingerprints, and their tests run these cases against fake probes. The rules are in
[`docs/agents/exp/run-format.md`](../../../docs/agents/exp/run-format.md) (environment identity).

`generate.py` rewrites `cases.json` from `acadus_exp.languages` and `acadus_exp.runs.identity_record`. The inputs
of each case are written by hand in the script, and the expected strings come from the reference code. Run it from
the `exp` folder:

```sh
uv run python fixtures/identity/generate.py            # rewrite cases.json
uv run python fixtures/identity/generate.py --check    # exit 1 when it is out of date
```

A test in `tests/test_identity_fixtures.py` fails when the committed file differs from the generator's output. The
IDE copies (`vscode/packages/test-fixtures/fixtures/acadus-exp-identity/` and
`jetbrains/src/test/testData/identity/`) are copied unchanged from this folder and never edited by hand.

## Case format

| Key | Meaning |
|---|---|
| `name`, `description` | Identification |
| `kind` | `r`, `julia`, `matlab`, `octave`, `stata` or `command` |
| `run` | Extra fields of the run block: `interpreter` (the executable to probe instead of the default), `interpreter_version` (Stata), `toolchain` (a list of argv lists, `command` only) |
| `files` | Project files, `{"text": "..."}` per project-relative path. Lock files are among them |
| `python_version` | `command` only: what the Python interpreter reports (`3.12.4`), or `null` when it does not run |
| `probes` | The commands that start and what they print: `argv`, `exit_code`, `stdout`, `stderr`; `start_error` (the program does not start) and `timed_out` mark the other two ways a probe fails. A command that is not listed does not start |
| `expect.identity` | The identity string for the inputs hash |
| `expect.problem` | Whether the record's `details` has a `problem` (the IDEs write a `note` in `details` in that case) |

Probe commands by kind: `<interpreter> --version` for `r`, `julia` and `octave` (default executables `Rscript`,
`julia`, `octave`), `<interpreter> -batch disp(version)` for `matlab` (default `matlab`), none for `stata`.
For `command`, each toolchain argv runs as written. The Python probe of a `command` producer is the IDE's own and is
not a case input beyond `python_version`.
