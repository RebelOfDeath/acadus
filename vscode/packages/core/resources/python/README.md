# Python parser files

The two WebAssembly files that artifact detection (`src/python/`) loads, copied unchanged from npm packages (not from the Kotlin plugin; the plugin parses Python with PyCharm's own parser):

| File | Package | Version | Licence |
|---|---|---|---|
| `web-tree-sitter.wasm` | `web-tree-sitter` | 0.27.2 | MIT |
| `tree-sitter-python.wasm` | `tree-sitter-python` | 0.25.0 | MIT |

Pin both versions and upgrade them together: a grammar built with a newer ABI than the runtime supports fails at `Language.load`. A test (`packages/core/test/python/wasmFiles.test.ts`) compares these copies with the installed packages, so a version bump that forgets the copy fails.

To update: `npm install -w packages/core --save-exact web-tree-sitter@<version>` and `tree-sitter-python@<version>`, copy `node_modules/web-tree-sitter/web-tree-sitter.wasm` and `node_modules/tree-sitter-python/tree-sitter-python.wasm` here, and change the versions above.

Code reads them through the `Resources` seam (`platform.resources.path('python/tree-sitter-python.wasm')`). The extension build copies this folder with the other resources.
