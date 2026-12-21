# Rust simulation: an Acadus example with a compiled producer

A Monte Carlo estimate of pi, written in Rust with no external crates, and a short LaTeX paper
that binds two of its numbers. It shows how a compiled program becomes a producer.

| Part | Where it is here |
|---|---|
| A build step | `.acadus/manifest.yaml`: `build: [cargo, build, --release, --quiet]` runs before the program |
| The program | `argv: [target/release/simulate]`, sources in `src/main.rs`, a fixed-seed SplitMix64 generator (seed 2026, 2,000,000 samples) |
| Toolchain identity | `toolchain: [[cargo, --version], [rustc, --version]]`: a new compiler makes the results stale |
| Fingerprinted sources | `inputs: [Cargo.toml, Cargo.lock, "src/**"]` |
| Output | `results/sim.json`, with the values `pi_estimate` and `std_error` |
| Bindings | `paper/main.tex`: `\acadusvalue{pi_estimate}` and `\acadusvalue{std_error}` |
| A Docker target | `.acadus/compute.yaml`: the target `docker` builds and runs in the `rust:1` image |

## What to install

- Rust (`cargo` and `rustc` on your `PATH`), or Docker to use the `docker` target instead.
- `acadus-exp` (`uv tool install acadus-exp`), which builds, runs and records the producer.
- Optionally the `acadus` command (`npm install --global @acadus-io/cli`) for the commands below,
  or open the folder in VS Code or a JetBrains IDE with Acadus installed.

## Trying it

```sh
acadus status                      # two results are stale: never produced
acadus regenerate --all-stale      # cargo build, then the program, then acadus-values.tex (add --target docker without Rust)
sed -i.bak 's/2_000_000/4_000_000/' src/main.rs && acadus status    # input_changed: the results are stale again
```

Run `acadus regenerate --all-stale` once more and both values change. Restore the file with
`mv src/main.rs.bak src/main.rs`. Compile the paper with `latexmk -pdf main.tex` in `paper/`.
