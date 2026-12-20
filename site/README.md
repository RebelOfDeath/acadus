# Acadus landing page

A one-page site that explains the Acadus vision and how the plugin, acadus-kb, and acadus-exp build
it. Plain HTML, CSS, and JavaScript with no build step and no dependencies, in the typography of the
plugin's documentation site (Archivo, Source Serif 4, JetBrains Mono; fonts under the SIL Open Font
License, see `fonts/OFL.txt`).

```sh
python3 -m http.server 8765    # then open http://127.0.0.1:8765/
```

`?at=0.4` jumps to that fraction of the page, which helps when taking screenshots. The page follows
the system's light or dark setting and turns its motion off for `prefers-reduced-motion`. Without
JavaScript every section is still plain, readable text.

This repository is local only and has no remote.
