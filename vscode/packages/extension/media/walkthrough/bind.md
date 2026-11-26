# Bind a value in the manuscript

Use `\acadusvalue{id}` where a number belongs. The value comes from the artifact with that id in the manifest, and Acadus writes it into the generated values file.

For a figure, put `% acadus:figure id=<id>` on its own line above `\includegraphics`. With the caret on the include line, **Acadus: Bind as Figure** inserts that comment for you.
