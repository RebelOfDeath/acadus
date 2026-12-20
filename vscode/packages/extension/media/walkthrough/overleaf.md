# Connect Overleaf

This step is optional. Acadus syncs the manuscript with an Overleaf project through its git bridge. The command asks for the project's git URL and for a git token, which you create in your Overleaf account settings.

The token is kept in VS Code's secret storage, never in a settings file or a command line. After the connection works, **Acadus: Pull from Overleaf** and **Acadus: Push to Overleaf** are in the Command Palette, and a pull that finds changes on both sides opens the review editor so that you choose which side wins for each change.
