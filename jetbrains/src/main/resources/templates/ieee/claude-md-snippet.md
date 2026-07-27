## IEEE manuscript style (IEEEtran / conference)

This manuscript uses IEEE's `IEEEtran` class (`conference` style — verify this is still what the
venue requires; journals use `journal` instead, some Computer Society venues need `compsoc` too).
Always consult and follow the `style-ieee` skill (`.claude/skills/style-ieee/SKILL.md`) before
editing `main.tex`, tables, figures, or the bibliography: never adjust margins/fonts, keep table
captions above (Roman-numeral "TABLE" label, no trailing period) and figure captions below with
`\label` after `\caption`, prefer vector graphics over bitmaps, and don't reintroduce
non-IEEE-compliant conventions (algorithm floats, `subfig` without `caption=false`, the
now-banned "Lena image") from old examples.
