# Site audit: accessibility, performance and search

December 2026, branch `oss/a11y`. Scope: `site/` (the landing page, `docs.css` and the docs pages that
`build.py` writes).

## How it was measured

Everything ran headless on the built site (`site/build.py`, served with `python3 -m http.server`):

- axe-core 4 in Playwright Chromium, tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a`, `wcag22aa`
  and `best-practice`. Four pages (`/`, `/docs/quickstart.html`, `/docs/agents/`,
  `/docs/agents/ide/mcp-tools.html`), light and dark, 1440x900, 1024x768 and 390x844, with and without
  `prefers-reduced-motion: reduce`: 48 runs. The landing page was scrolled through once before each run
  so the scroll-driven states exist.
- Lighthouse 12 with `chrome-headless-shell` (`--headless=new`), desktop preset and the default mobile
  emulation.
- A Playwright script for the keyboard (Tab through the whole page, arrow keys, Home and End in every
  tab list and in the globe's list), the live region, running animations, canvas changes on and off
  screen, timers with the demo off screen, horizontal overflow and target sizes at 390 px.
- Chrome's `Performance.getMetrics` over 5 s for the cost of the globe and the demo.

## Results

### axe-core, 48 runs

| Page | Before: rule hits (elements) | After |
|---|---|---|
| `/` | 28 (146): color-contrast, heading-order, scrollable-region-focusable | 0 |
| `/docs/quickstart.html` | 12 (220): color-contrast | 0 |
| `/docs/agents/` | 12 (820): color-contrast | 0 |
| `/docs/agents/ide/mcp-tools.html` | 16 (1068): color-contrast, scrollable-region-focusable | 0 |
| All | 68 (2254) | 0 |

A rule hit counts one rule failing in one run, so the same problem counts once per theme, viewport and
motion setting. In the middle of the work axe also reported `landmark-unique` (two table regions with the
same name) and `target-size` (the docs rail's footer links overlapped); both were fixed before the
final run.

### Lighthouse

| Page, mode | Performance | Accessibility | Best practices | SEO | Agentic browsing |
|---|---|---|---|---|---|
| `/` desktop, before | 100 | 95 | 100 | 100 | 100 |
| `/` desktop, after | 100 | 100 | 100 | 100 | 100 |
| `/` mobile, before | 87 | 95 | 100 | 100 | 83 |
| `/` mobile, after | 99 | 100 | 100 | 100 | 99 |
| `/docs/quickstart.html` desktop, before | 99 | 95 | 100 | 100 | 98 |
| `/docs/quickstart.html` desktop, after | 100 | 100 | 100 | 100 | 100 |
| `/docs/quickstart.html` mobile, before | 100 | 95 | 100 | 100 | 100 |
| `/docs/quickstart.html` mobile, after | 100 | 100 | 100 | 100 | 100 |

| `/`, mode | LCP | CLS | TBT |
|---|---|---|---|
| desktop, before | 0.3 s | 0.003 | 0 ms |
| desktop, after | 0.4 s | 0.002 | 0 ms |
| mobile, before | 1.4 s | 0.256 | 10 ms |
| mobile, after | 1.6 s | 0.058 | 10 ms |

The mobile CLS came from the web fonts re-wrapping the hero (0.198 of the 0.256 on the hero text). The
two fonts the hero uses are now preloaded. The LCP difference is within run-to-run noise on a local
server. Lighthouse's SEO score was 100 before and after; the search and agent changes below are outside
what it scores. The remaining Lighthouse notes are unminified CSS and JS (4 KiB and 11 KiB) and cache
headers, which belong to the host.

### Cost of the moving parts (1440x900, 5 s samples)

| State | Script ms per s | Main-thread task ms per s | Layouts per s |
|---|---|---|---|
| Globe on screen | 15.5 | 55.6 | 0 |
| Globe paused | 0 | 0 | 0 |
| Demo on screen, before | 0.5 | 30.0 | 62 |
| Demo on screen, after | 0.7 | 5.6 | 1.4 |
| Scrolled past both | 0 | 0 | 0 |

The demo's 62 layouts a second came from the scene tab's progress line animating `width`. On mobile,
Lighthouse attributes 550 ms of the page's total main-thread time to `site.js` (112 ms of it script
evaluation) under 4x CPU throttling.

### Keyboard, motion and mobile checks (after)

- Tab reaches 25 stops and leaves the page at the end, with no trap. Every stop shows the 3 px signal
  outline.
- The install tabs, the demo's host tabs and the scene tabs follow the ARIA tabs pattern: arrow keys move
  and select, Home and End go to the ends, one Tab stop per list.
- The globe's 18 names are one Tab stop; arrow keys, Home and End move between them.
- The live region stays silent through 12 s of autoplay and speaks once when a scene is chosen.
- With reduced motion: no running animations on the page, the globe canvas does not change, and the demo
  shows each scene's end state.
- Without reduced motion: the globe canvas does not change while it is off screen, and the demo sets no
  timers while it is off screen.
- At 390 px: no horizontal overflow on any of the four pages.

## What changed

### Contrast

- `--ink-3` (small grey labels) is `#625f57` in light (was `#85827a`, 3.34:1 on the paper, now 5.6:1) and
  `#8f8c83` in dark (was `#7c7970`, 3.96:1 on `--paper-2`, now 5.1:1), in `site.css` and `docs.css`. This
  covers the "Built in" lines, the demo's panel tabs and explorer heading, the docs sidebar numbers and
  group labels.
- White text on the signal orange (the demo's stale status and the pressed button, 3.75:1) is now
  `#121211` (4.99:1 in light, 6.03:1 in dark).
- The Claude Code diff colours in the demo have dark-theme values (`--del`, `--ins`); the light ones were
  3.4:1 and 3.9:1 on the dark terminal.

### Keyboard and screen readers

- The globe's names are a list of links beside the canvas (`.globe-links`), which `site.js` also reads to
  draw the globe. The list is visually hidden; the focused name appears under the globe with its focus
  ring and "n of 18. Arrow keys for the others.", and the globe turns to bring it to the front and
  underlines it.
- The demo: the tab lists have ids and `aria-controls`, and both control one `tabpanel` named by the
  selected host and scene. The window's `role="img"` label now says which scene and host it shows and
  what the scene ends with. The caption is no longer `aria-live`. A separate visually hidden live region
  speaks the scene's summary once, when someone picks a scene or a host, and stays silent during autoplay.
  Home and End work in both tab lists.
- The PDF mock's `h4` and `h5` (headings out of order inside the demo) are styled paragraphs.
- The loop diagram takes the focus when it scrolls sideways on a narrow screen, so the keyboard can
  scroll it.
- Docs: every table sits in a focusable region named after its header cells ("Table: Property, Value"),
  numbered when two tables share them. The `#` link after each heading is named "Link to the section
  ..." and shows when it has the focus (it was invisible until hover).

### Motion

- A Pause button under the globe and one beside the demo's host tabs (WCAG 2.2.2: both move for longer
  than five seconds). Choosing a scene or a host also stops the demo's autoplay; the scene still plays
  through once.
- With reduced motion the hero's scroll drift (`--squeeze`) is no longer set. The heading load-in, the
  globe, the loop diagram draw-in, the stage ring transition, the demo scenes and the link underline were
  already off.

### Performance

- The scene tab's progress line animates `transform: scaleX` in place of `width`.
- The scroll handler reads every position before it writes any style, so a frame forces one layout at
  most.
- `archivo.woff2` and `source-serif-4.woff2` are preloaded on the landing page; docs pages preload
  `archivo.woff2`. The fonts already used `font-display: swap`.
- Docs images get their `width` and `height` from the PNG header, plus `loading="lazy"` and
  `decoding="async"`.
- Already in place and confirmed: the globe's canvas DPR is capped at 2, the globe and the demo stop while
  off screen or in a hidden tab, and the scroll listener is passive and runs once per animation frame.

### Mobile

- Nav, hero and footer links have 4 px of vertical padding, so their targets are 24 px tall; the docs
  rail footer has a taller line height for the same reason.
- The demo's host tabs no longer wrap at 390 px (the Pause button moves under them), and the editor's
  bottom panel is 184 px tall on narrow screens so the Regenerate button is not cut off.

### Hero

- Removed the "Works with ..." line and the globe hint, with their CSS. The footer's trademark line
  stays.

### Search engines and agents

- The landing page's `<title>` is "Acadus". The meta description now says what Acadus is; Open Graph and
  Twitter tags keep the descriptive title, with `og:type`, `og:image` (1200x630), `summary_large_image`
  and `theme-color` for both themes.
- `site/og.png` is a headless screenshot of `site/og.html`: the wordmark on the dark paper with the
  headline. Docs pages use it too.
- The lede starts with a plain statement an answer engine can quote: "Acadus is an open-source tool for
  Claude Code, VS Code and JetBrains IDEs that keeps the entire research loop in one place ...".
- JSON-LD on the landing page: `SoftwareApplication` (name, description, `DeveloperApplication`,
  operating systems, `softwareVersion`, Apache-2.0 licence URL, free offer, `sameAs` the GitHub
  repository, author and creator Roham Koohestani) and `WebSite`. `build.py` replaces the version with
  the one in `kb/pyproject.toml` when it copies the page.
- Docs pages: `og:type` article, the social image, Twitter tags, a `TechArticle` JSON-LD block (headline,
  description, url, `dateModified` from the last commit that touched the source, section, author,
  licence), `<link rel="alternate" type="text/markdown">` to the page's Markdown copy, and a "Markdown"
  link in the eyebrow. Guide pages now get Markdown copies too (only agent pages had them).
- Titles are unique (76 pages, 76 titles); each page has one `h1` and no skipped heading levels; no link
  reads "Learn more" or "here". The eyebrow's "Source" link reads "Source on GitHub".
- `sitemap.xml` has `lastmod` on every URL (75 URLs, absolute).
- `robots.txt` allows every crawler and names the search and AI crawlers (Googlebot, Bingbot,
  Google-Extended, GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-User, Claude-SearchBot,
  PerplexityBot, Perplexity-User, Applebot-Extended, CCBot) in the same allow group, and points at the
  sitemap.
- `llms.txt` keeps the convention (H1, a summary blockquote, sections of links with one-line
  descriptions); the guide's links under Optional now point at the Markdown copies. "PyCharm plugin" in
  the summary is now "a plugin for JetBrains IDEs", as on the landing page. `llms-full.txt` is generated
  on every build.

## Left as is

- The globe costs about 15 ms of script and 55 ms of main-thread work per second while it turns on
  screen; it stops when paused, off screen, or with reduced motion.
- The docs heading `#` links are 16 to 22 px wide. axe passes them under the spacing exception of
  WCAG 2.5.8.
- Minifying CSS and JS and cache headers are left to the host.
