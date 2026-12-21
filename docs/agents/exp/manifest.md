---
title: The manifest (version 2)
order: 340
description: The Python-side reference for .acadus/manifest.yaml version 2.
section: Experiments
---

`.acadus/manifest.yaml` declares the project's producers and their artifacts. Version 1 is
defined by the Acadus plugin. Version 2 is a superset that adds how a producer runs, its
parameters, and its default target. acadus-exp reads both into one model
(`acadus_exp.manifest`).

```yaml
version: 2          # 1 or 2
project: my-paper   # optional
producers: []
```

## Version 1 compatibility

The reader accepts what the plugin's parser accepts, with the same defaults and the same
problem messages. A malformed entry is skipped and reported, and the rest of the file still
loads:

- a producer that is not a map, or lacks `id` or `script`, is skipped;
- an artifact without `id`, with an invalid `kind`, or without `path` is skipped;
- a `tests` entry with a bad idea id, version, or knowledge base id is skipped, and at most 100 entries are used;
- a duplicate producer id (the later declaration wins) and a duplicate artifact id are reported;
- a version other than 1 or 2 is reported, and parsing goes on.

Optional fields have the plugin's defaults: `interpreter` is `project`, `inputs` accepts a
single string, and values in `env` are turned into strings. The reader reads the manifest
file only. It does not merge run records the way the plugin does.

The plugin reads version 1 only. It learns version 2 in a later task, so a manifest that has
been migrated is not valid for the current plugin. Run `acadus-exp manifest migrate` once the
plugin side is ready.

## Producer fields

Fields of version 1 keep their meaning: `id`, `script`, `interpreter`, `args`, `env`, `cwd`,
`inputs`, `artifacts`, `values`, and `tests` (see the plugin's manifest documentation).
Version 2 adds:

| Field | Type | Default | Meaning |
|---|---|---|---|
| `run` | map | none | How the producer runs; see below. Replaces `script` |
| `params` | map | `{}` | Declared parameters |
| `target` | string | none | Default target, a name from the [compute configuration](configuration.md) |
| `params_style` | `args`, `env`, or `both` | `both` | How parameters reach the command |

`script:` stays valid and means `run: {kind: python, script: ...}`, with `interpreter` and
`args` at the producer level. Giving both `script` and `run` is a problem. With `run`, the
fields `interpreter` and `args` go inside it; at the producer level they are a problem.

### The run block

`kind: python` takes `script` (required), `interpreter` (default `project`), and `args`:

```yaml
run: {kind: python, script: scripts/train.py, interpreter: .venv/bin/python, args: [--fast]}
```

`kind: command` takes exactly one of `argv` (a list) and `shell` (a string that runs with `bash -c`):

```yaml
run: {kind: command, argv: [./eval.sh, --full]}
run: {kind: command, shell: "make data && python prep.py"}
```

`kind: r`, `julia`, `matlab`, `octave`, and `stata` run a script of that language. Each takes `script`
(required, a path that the working directory resolves), `args` (a list, optional), and `interpreter` (an executable
name or path, optional; the default is in the table). The producer's `script` is the run block's `script`, so the
script is a fingerprint input, the same as for `python`. Parameters reach the script the way they do for `python`
(`params_style`), except where the table says otherwise.

| Kind | Default interpreter | Command line | Parameters | Lock file in the identity |
|---|---|---|---|---|
| `r` | `Rscript` | `Rscript <script> <args> <params>` | `params_style` `both` (default), `env`, or `args` | `renv.lock` |
| `julia` | `julia` | `julia --project=<project root> <script> <args> <params>` | as for `r` | `Manifest.toml`, else `JuliaManifest.toml` |
| `matlab` | `matlab` | `matlab -batch "run('<script>')"` | environment only | none |
| `octave` | `octave` | `octave --no-gui --quiet <script> <args> <params>` | as for `r` | none |
| `stata` | `stata-mp`, else `stata-se`, else `stata` | `<stata> -b do <script> <args>` | environment only | none |

```yaml
run: {kind: r, script: analysis/models.R, args: [--fast]}
run: {kind: julia, script: src/simulate.jl}
run: {kind: matlab, script: matlab/fit_model.m}
run: {kind: octave, script: src/fit.m, interpreter: /opt/octave/bin/octave}
run: {kind: stata, script: do/regressions.do, interpreter_version: "18.0"}
```

- The Julia project root is written relative to the working directory (`.`, or `..` for a producer whose `cwd` is one folder deep), so it is the code directory of the run on every host and inside a container. The lock file is looked for in the code directory.
- `matlab` and `stata` read parameters from `ACADUS_PARAM_<NAME>` only (`getenv` in MATLAB). Without `params_style` the style is `env`. `params_style: args` or `both` on them is a problem, and the producer is skipped.
- `matlab` has no `args`: its command line has no place for them. A non-empty `args` is a problem. Declare `params` instead.
- `stata` accepts `interpreter_version`, a string. Stata does not print its version in batch mode, so without this field the identity says `stata=unknown`. No other kind has this field.
- Stata exits with status 0 when a do file fails. See [Failures that the exit code does not show](running.md#failures-that-the-exit-code-does-not-show) for how the run decides.
- `command` in the run record holds the command line, after the environment wrapped it.

### Compiled languages and workflow managers

C, C++, Fortran, Rust, and JVM languages run through `kind: command`, which takes two more optional fields.

| Field | Type | Meaning |
|---|---|---|
| `build` | list of strings, or a string | A step that runs on the target before the command, in the same working directory and environment. A list is an argv; a string runs with `bash -c`. A build that fails fails the run with the code `build-failed`. A build that works is not an artifact |
| `toolchain` | list of argv lists | Commands that run on the target before the build. The first line of each one's output joins the environment identity as `tool1=<line>`, `tool2=<line>`, and so on, in order, so a new compiler makes the results stale |

```yaml
run:
  kind: command
  build: [cargo, build, --release]
  argv: [target/release/simulate]
  toolchain: [[cargo, --version], [rustc, --version]]
inputs: [src/**, Cargo.toml, Cargo.lock]
```

The sources are fingerprint inputs through `inputs`, as for any producer. The usual globs per toolchain:

| Toolchain | `build` | `inputs` |
|---|---|---|
| CMake | `cmake -S . -B build && cmake --build build` as a shell string | `CMakeLists.txt`, `src/**` |
| Cargo | `[cargo, build, --release]` | `Cargo.toml`, `Cargo.lock`, `src/**` |
| Gradle | `[./gradlew, build]` | `build.gradle*`, `settings.gradle*`, `gradle/**`, `src/**` |
| Maven | `[mvn, -q, package]` | `pom.xml`, `src/**` |
| Fortran with fpm | `[fpm, build, --profile, release]` | `fpm.toml`, `src/**`, `app/**` |
| Fortran or C with Make | `[make]` | `Makefile`, `src/**` |

```yaml
producers:
  - id: simulate_cmake
    run:
      kind: command
      build: "cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build"
      argv: [build/simulate, --steps, "1000"]
      toolchain: [[cmake, --version], [c++, --version]]
    inputs: [CMakeLists.txt, "src/**"]
    artifacts:
      - {id: trajectory, kind: figure, path: results/trajectory.csv}

  - id: simulate_jvm
    run:
      kind: command
      build: [./gradlew, --quiet, build]
      argv: [java, -jar, build/libs/simulate.jar]
      toolchain: [[java, -version], [./gradlew, --version]]
    inputs: ["build.gradle*", "settings.gradle*", "gradle/**", "src/**"]
    artifacts:
      - {id: summary, kind: value, path: results/summary.json, selector: "$.rmse", format: ".3f"}

  - id: simulate_fortran
    run:
      kind: command
      build: [fpm, build, --profile, release]
      argv: [fpm, run, --profile, release, --target, simulate]
      toolchain: [[gfortran, --version], [fpm, --version]]
    inputs: [fpm.toml, "src/**", "app/**"]
    artifacts:
      - {id: field, kind: figure, path: results/field.csv}
```

`toolchain` runs inside the environment of the target, so a `modules` environment loads its modules first and a
`conda` or `venv` environment puts its tools first on the path. A container environment skips it: the image digest
in `image=<digest>` already pins the compilers, and the build runs inside the container. A toolchain command that does
not run, or prints nothing, gives `toolN=unknown` and a `problem` in the identity's `details`. A line is one line of
text with `;` replaced by `_`, so it fits the identity string.

Workflow managers are `kind: command` producers whose outputs are declared as artifacts. The manager decides what
to rerun; acadus-exp records the whole invocation as one run.

```yaml
producers:
  - id: align_snakemake
    run: {kind: command, argv: [snakemake, --cores, "8", --use-conda, results/summary.json],
          toolchain: [[snakemake, --version]]}
    inputs: [Snakefile, "workflow/**", "config/**", "data/raw/**"]
    artifacts:
      - {id: summary, kind: value, path: results/summary.json, selector: "$.mapped_fraction", format: ".1%"}
      - {id: coverage, kind: figure, path: results/coverage.pdf}

  - id: align_nextflow
    run: {kind: command, argv: [nextflow, run, main.nf, -profile, standard, --outdir, results],
          toolchain: [[nextflow, -version]]}
    inputs: [main.nf, nextflow.config, "modules/**", "data/raw/**"]
    artifacts:
      - {id: counts, kind: figure, path: results/counts.tsv}
```

An unknown field in a run block is a problem, because a misspelled field would otherwise be
dropped without notice. Other kinds (from a runner plugin) are accepted when the registry
offers them, and their fields are kept as given.

### Parameters

```yaml
params:
  lr: {default: 0.1}                         # type float, from the default
  epochs: {default: 10, type: int}
  model: {default: small, choices: [small, large]}
  seed: 7                                    # a bare value is the default
  tag: {type: str}                           # no default: a value is required
```

A declaration has `default`, `type` (`int`, `float`, `str`, `bool`; inferred from the default,
`str` without one), `choices`, and `description`. Defaults and choices are checked against the
type when the manifest loads. YAML reads an unquoted `1` as an int, so quote a string default
that looks like a number.

`resolve_params(producer, overrides)` turns `--param name=value` strings into typed values.
Strings are coerced (`bool` accepts `true`, `false`, `yes`, `no`, `on`, `off`, `1`, `0`;
`int` and `float` reject text and non-finite numbers). An unknown name, a bad value, a value
outside `choices`, and a missing required value are all reported together. The result is sorted
by name, so the same input always gives the same command line.

### How parameters reach the command

`params_style: args` appends `--name value` after the producer's own arguments (as two
arguments, so a value with spaces stays one). `env` sets `ACADUS_PARAM_<NAME>` (upper-cased).
`both`, the default, does both. Booleans print as `true` and `false`.

`both` is the default because environment variables cannot break a script that ignores them,
and the artifact helper can record them. A script that does not parse arguments should set
`params_style: env`. For a `shell` command, the arguments become the shell string's positional
parameters (`"$@"`).

## Checking and migrating

```sh
acadus-exp manifest check            # problems as JSON, exit 1 when there are errors
acadus-exp manifest migrate --dry-run
acadus-exp manifest migrate
```

Migration changes the `version:` line from 1 to 2 and nothing else. Every version 1 field keeps
its meaning in version 2 and `script:` stays valid, so comments, key order, and layout stay as
they are, and the migration needs no round-trip YAML library. A file whose version line cannot
be found (for example a top-level flow mapping) is refused with a request to edit it by hand.

The JSON Schema for version 2 is `src/acadus_exp/schema/manifest-2.schema.json`.
