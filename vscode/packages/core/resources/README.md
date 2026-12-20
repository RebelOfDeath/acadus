# Bundled resources

Files that `packages/core` reads at run time and that the Kotlin plugin bundles under `src/main/resources`. Every file here is copied unchanged from `git ls-files` of `acadus-plugin/src/main/resources` (decision L14), never from untracked build leftovers and never edited. The one exception is `python/`, which holds two WebAssembly files copied from npm packages (its own README says which).

Each folder is copied by the workstream that ports the code that reads it.

| Folder or file                                   | Copied by | Read by                                |
| ------------------------------------------------ | --------- | -------------------------------------- |
| `latex/` (`acadus.sty`, `acadus-values.sty`)     | C3        | project scaffolding, LaTeX engine      |
| `prompts/` (`<id>/v<n>.txt`, `index.properties`) | C4        | prompt templates                       |
| `reference.conf`                                 | C4        | layered configuration                  |
| `templates/` (`<id>/...`)                        | C7        | project scaffolder, template migration |
| `skills/`                                        | C7        | skill registry, scaffolder             |
| `schemas/` (manifest JSON Schema)                | C2        | manifest validation                    |
| `python/` (two WebAssembly files from npm)       | C2        | Python artifact detection              |

The plugin's `META-INF`, `icons`, `intentionDescriptions` and `messages` folders have no counterpart in core and are not copied here.

Core code reads these files through the `Resources` seam (`platform.resources`), never by a path relative to its own source. Under vitest and from source the root is this folder. In the extension build, E1 copies this folder to `packages/extension/dist/resources` and sets that as the root at activation.
