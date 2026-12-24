# Bundled resources

Files that `packages/core` reads at run time and that the Kotlin plugin bundles under `src/main/resources`. Every file here is copied unchanged from `git ls-files` of `jetbrains/src/main/resources`, never from untracked build leftovers and never edited. The one exception is `python/`, which holds two WebAssembly files copied from npm packages (its own README says which).

| Folder or file                                   | Read by                                |
| ------------------------------------------------ | -------------------------------------- |
| `latex/` (`acadus.sty`, `acadus-values.sty`)     | project scaffolding, LaTeX engine      |
| `prompts/` (`<id>/v<n>.txt`, `index.properties`) | prompt templates                       |
| `reference.conf`                                 | layered configuration                  |
| `templates/` (`<id>/...`)                        | project scaffolder, template migration |
| `skills/`                                        | skill registry, scaffolder             |
| `schemas/` (manifest JSON Schema)                | manifest validation                    |
| `setup/features.json`                            | setup catalogue (features and states)  |
| `python/` (two WebAssembly files from npm)       | Python artifact detection              |

The plugin's `META-INF`, `icons`, `intentionDescriptions` and `messages` folders have no counterpart in core and are not copied here.

Core code reads these files through the `Resources` seam (`platform.resources`), never by a path relative to its own source. Under vitest and from source the root is this folder. The extension build copies this folder to `packages/extension/dist/resources` and the extension sets that as the root at activation.
