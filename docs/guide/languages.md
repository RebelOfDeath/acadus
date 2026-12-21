---
title: Languages
order: 6.5
description: Which programming languages can produce results for the paper, and what each one needs installed.
section: Use
---

# Languages

A producer is any program that writes the files your paper uses. It does not have to be Python. Acadus runs scripts in the languages below and programs written in compiled languages.

Acadus runs them through `acadus-exp` ([Experiments](experiments.md)), which is the default runner. The built-in runner (see [Settings](settings.md)) runs Python only. The `acadus` command line uses `acadus-exp` when it is installed.

## Scripts

| Language | `kind` | Needs on the machine | Notes |
|---|---|---|---|
| Python | `python` | Python, or the project's virtual environment | The default. `script:` alone means Python |
| R | `r` | `Rscript` | An `renv.lock` file is part of the run's environment record |
| Julia | `julia` | `julia` | `Manifest.toml` is part of the record |
| MATLAB | `matlab` | `matlab` with `-batch` support | Settings reach the script as environment variables |
| Octave | `octave` | `octave` | Choose it for `.m` files with the setting `acadus.languages.mPreference` |
| Stata | `stata` | `stata-mp`, `stata-se` or `stata` | Settings reach the do file as environment variables. A failing do file fails the run |

Each script producer needs a `run` block and `version: 2` in the manifest:

```yaml
version: 2
producers:
  - id: fit
    run: {kind: r, script: scripts/fit.R}
    inputs: [data/yield.csv]
    artifacts:
      - {id: r2, kind: value, path: results/metrics.json, selector: $.r_squared, format: ".3f"}
```

Replace `r` with `julia`, `matlab`, `octave` or `stata` for the other languages. Acadus records the language's version with each run, so a new R or Julia release makes the results stale.

## Compiled languages

C, C++, Fortran, Rust, Java and Kotlin run as a command. A `build` step runs first, on the machine that runs the program. `toolchain` lists the commands that print the compiler versions, and a new compiler makes the results stale. `inputs` lists the source files.

```yaml
version: 2
producers:
  - id: simulate
    run:
      kind: command
      build: [cargo, build, --release, --quiet]
      argv: [target/release/simulate]
      toolchain: [[cargo, --version], [rustc, --version]]
    inputs: [Cargo.toml, Cargo.lock, "src/**"]
    artifacts:
      - {id: pi_estimate, kind: value, path: results/sim.json, selector: $.pi_estimate, format: ".5f"}
```

The same pattern works for CMake, Make, Gradle, Maven and Fortran's `fpm`. A machine without the compiler can build and run in a container by choosing a Docker target.

## Workflow tools

Snakemake, Nextflow and Make are commands too. Declare the files they write as artifacts, and the tool decides what to rerun.

## Declaring results

In an R, Julia, MATLAB, Octave or Stata script, **Register as Producer** finds the lines that save figures and tables (`ggsave`, `savefig`, `saveas`, `graph export` and similar) and writes the manifest entry. Compiled programs are declared by hand.

## Examples

- [`examples/r-regression`](https://github.com/RebelOfDeath/acadus/tree/main/examples/r-regression) fits a model in R.
- [`examples/rust-simulation`](https://github.com/RebelOfDeath/acadus/tree/main/examples/rust-simulation) builds and runs a Rust program.

## Next

- [Experiments](experiments.md)
- [Concepts](concepts.md)

Full reference: [agent docs](../agents/exp/manifest.md#the-run-block)
