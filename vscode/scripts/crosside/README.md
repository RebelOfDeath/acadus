# Cross-IDE check

Proves with real runs that a project the PyCharm plugin regenerated opens in the VS Code extension's core with
everything fresh and the same values, and the reverse.

## What runs

1. `prepare-clone.sh` clones `acadus-plugin` into a scratch folder (`/tmp/acadus-plugin-clone`) and patches the
   clone's `build.gradle.kts` (`clone-build.patch`) so that it builds against a locally installed PyCharm. The
   plugin checkout itself is never touched. The clone is at commit d4e8d2c; the two uncommitted files of the
   checkout concern the PDF preview and compile notifications and do not affect this check.
2. `run-kotlin.sh prepare <out>` copies `CrossIdeProjectTest.kt` into the clone and runs it in prepare mode. The
   test copies `acadus-plugin/examples/iris-classification` into a test project, makes it a git repository,
   gives it a project SDK, and regenerates every producer with the plugin's own services (`ExecutionService`
   with the built-in runner, `PropagationService`, `ProvenanceGraphService`, `FingerprintService`,
   `StalenessDetector`). It then pushes to a local bare repository through `OverleafSyncAdapter`, which leaves
   `.acadus/overleaf-shadow/`, writes the plugin's project settings to `.idea/acadus.xml` and
   `.idea/acadus-runner.xml`, and copies the result to `<out>/project`. `<out>/kotlin-prepare-report.json` holds
   what the plugin computed (hashes, value texts, bindings, stale reasons, run record facts).
3. The vitest files open `<out>/project` with the extension's service registrations:
   - `packages/core/test/crosside/CrossIde.integration.test.ts`: part 1 (PyCharm to VS Code: graph, staleness,
     values, run records, fingerprints, Explain Freshness), part 2 (the TypeScript core regenerates `train` and
     writes `<out>/project-after-ts`), negative controls, and part 3 (Overleaf base recovery from the plugin's
     shadow clone).
     Part 2b opens the project in a window with no interpreter selected: the environment identity is the one of
     `python3` on PATH (decision L20), so the PyCharm artifacts stay fresh. It also leaves
     `<out>/project-after-ts-no-interpreter`, a regeneration in such a window; `run-kotlin.sh check` on it passes.
   - `packages/extension/test/unit/import/crossIde.integration.test.ts`: Import Settings from PyCharm against
     the `.idea` files of step 2.
4. `run-kotlin.sh check <out> <out>/project-after-ts` runs the same Kotlin test in check mode: the plugin reads the
   TypeScript-written `graph.json`, run record and values file, and must find everything fresh and readable. It
   also reports whether it rewrote `graph.json` with different bytes.

`run-all.sh [out-dir]` does all of it.

## Requirements

- Gradle 9.5 (the wrapper downloads it once), a JDK 21 or later on the machine (Gradle runs on JDK 25 here), a
  local PyCharm 2026.3 (`PYCHARM_APP`, default `~/Applications/PyCharm.app`). The Gradle plugin of the
  IntelliJ Platform must be reachable once to resolve; PyCharm itself is not downloaded.
- `python3` with `numpy` and `matplotlib` (the example's scripts import them). `ACADUS_CROSSIDE_PYTHON` names the
  interpreter used as the project SDK and as the VS Code side's selected interpreter; the default is
  `python3` on `PATH`.
- `git` on `PATH`.

## Running the pieces by hand

```bash
scripts/crosside/prepare-clone.sh
scripts/crosside/run-kotlin.sh prepare /tmp/crosside-out
ACADUS_CROSSIDE_PROJECT=/tmp/crosside-out/project npm run test:tools -- CrossIde crossIde
scripts/crosside/run-kotlin.sh check /tmp/crosside-out /tmp/crosside-out/project-after-ts
```

Without `ACADUS_CROSSIDE_PROJECT` (or when the folder has no manifest) the vitest files skip. Without
`ACADUS_CROSSIDE_MODE` the Kotlin test does nothing, so it never runs as part of a normal `./gradlew test` of the
clone.

## Deviations from a real PyCharm window

- The test platform's heavy project is `.ipr`-based, so the plugin's own save would write the settings into an
  `.ipr` file. The test serializes the same state objects with the platform's `XmlSerializer` into
  `.idea/acadus.xml` and `.idea/acadus-runner.xml`, which is the form a directory-based project has.
- The project SDK is a generic SDK with the interpreter as its home path, because the Python plugin's SDK type is
  not registered in the headless test platform. The plugin reads only the SDK's home path.
- `VcsProvenanceService` answers from the `git` command, since the IDE's git integration does not track a
  project that is not opened as a VCS root.
- The AI rewrite service returns the sentence unchanged. No value changes in the check, so no rewrite is asked
  for in any case.
- On the VS Code side the interpreter locator is a fixed one that returns the SDK's path, standing in for the
  Python extension's selection. Part 2b leaves it out: with no `.venv` and no selection the identity is that of
  `python3` on PATH (decision L20), which is also the SDK here, so the project stays fresh.
