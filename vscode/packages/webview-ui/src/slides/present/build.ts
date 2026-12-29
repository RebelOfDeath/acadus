import { type PresentationData, runPresentation } from './player';

export type { PresentationData, PresentationSlide } from './player';

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** JSON that can stand inside a script element. */
const scriptJson = (value: unknown): string =>
  JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');

const CSS = `
:root { color-scheme: dark; --ratio: 1.7778; --current: 60vw; --next: 30vw; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { height: 100%; margin: 0; }
body { overflow: hidden; background: #000; color: #e8e8e8; font: 15px/1.45 system-ui, sans-serif; }
#stage { position: absolute; inset: 0; margin: auto; overflow: hidden; background: #000;
  width: min(100vw, calc(100vh * var(--ratio))); aspect-ratio: var(--ratio); }
#stage img { position: absolute; inset: 0; width: 100%; height: 100%; user-select: none; -webkit-user-drag: none; }
#links a { position: absolute; z-index: 3; }
#blank { position: absolute; inset: 0; z-index: 5; }
body:not(.presenter) #blank { position: fixed; }
#blank.black { background: #000; }
#blank.white { background: #fff; }
#laser { position: absolute; z-index: 6; width: 1.6%; aspect-ratio: 1; margin: -0.8% 0 0 -0.8%; border-radius: 50%;
  background: #ff2a2a; box-shadow: 0 0 12px 4px rgba(255, 42, 42, 0.55); pointer-events: none; }
body.idle:not(.presenter), body.idle:not(.presenter) * { cursor: none; }
body.pointing #stage, body.pointing #stage * { cursor: none; }
button { font: inherit; color: inherit; background: #2b2d30; border: 1px solid #45484d; border-radius: 5px;
  padding: 5px 12px; cursor: pointer; }
button:hover { background: #393c41; }
button[aria-pressed='true'] { background: #7a2424; border-color: #c94f4f; }
button:focus-visible, a:focus-visible { outline: 2px solid #6fb3ff; outline-offset: 1px; }
.bar { position: fixed; z-index: 7; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; gap: 6px;
  padding: 6px; background: rgba(24, 25, 27, 0.94); border: 1px solid #45484d; border-radius: 8px; transition: opacity 0.2s; }
.idle .bar:not(:focus-within), .presenter .bar { opacity: 0; pointer-events: none; }
.presenter .bar { display: none; }
#message { position: fixed; z-index: 9; left: 50%; top: 20px; transform: translateX(-50%); padding: 8px 14px;
  background: #18191b; border: 1px solid #45484d; border-radius: 6px; }
dialog { color: inherit; background: #1b1c1e; border: 1px solid #45484d; border-radius: 8px; }
dialog::backdrop { background: rgba(0, 0, 0, 0.6); }
#overview { width: 92vw; max-width: none; height: 88vh; max-height: none; padding: 20px; overflow: auto; }
#overview[open] { display: grid; gap: 16px; align-content: start;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
#overview button { padding: 6px; text-align: left; background: none; border-color: transparent; }
#overview button:hover { border-color: #6b7077; }
#overview button[aria-current] { border-color: #6fb3ff; }
#overview img { display: block; width: 100%; aspect-ratio: var(--ratio); }
#overview span { display: block; margin-top: 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#help { padding: 20px 26px; }
#help h2 { margin: 0 0 10px; font-size: 16px; }
#help dl { display: grid; grid-template-columns: auto auto; gap: 5px 24px; margin: 0; }
#help dt { color: #fff; }
#help dd { margin: 0; color: #b5b8bd; }
#presenter { display: grid; height: 100%; padding: 16px; gap: 16px; background: #18191b;
  grid-template: 'current side' auto 'notes notes' minmax(0, 1fr) 'foot foot' auto / var(--current) minmax(0, 1fr); }
#presenter.beside { grid-template: 'current side' auto 'current notes' minmax(0, 1fr) 'foot foot' auto / var(--current) minmax(0, 1fr); }
#current { grid-area: current; }
.presenter #stage { position: relative; inset: auto; margin: 0; width: 100%; }
#presenter h2 { margin: 0 0 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; font-weight: 600;
  line-height: 22px; color: #b5b8bd; }
#presenter #position { color: #e8e8e8; }
.side { grid-area: side; display: flex; flex-direction: column; justify-content: space-between; gap: 12px; min-width: 0; }
.next img, #next-end { display: block; width: min(100%, var(--next)); aspect-ratio: var(--ratio); background: #000; }
#next-end { display: flex; align-items: center; justify-content: center; color: #b5b8bd; }
#time { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
#timer, #clock { font-size: 26px; line-height: 32px; font-variant-numeric: tabular-nums; }
#timer { margin-right: 6px; }
#clock { margin-left: auto; color: #b5b8bd; }
.notes { grid-area: notes; display: flex; flex-direction: column; min-height: 0; }
.silent .notes { display: none; }
#presenter.silent:not(.beside) { align-content: center; grid-template-rows: auto 0 auto; }
.notes header { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.notes header h2 { flex: 1; margin: 0; }
#notes { flex: 1; min-height: 0; overflow: auto; padding: 10px 14px; background: #222427; border-radius: 5px; line-height: 1.5;
  white-space: pre-wrap; overflow-wrap: anywhere; }
#notes.empty { color: #8d9197; }
.foot { grid-area: foot; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
#announce { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (prefers-reduced-motion: reduce) { .bar { transition: none; } }
@media (forced-colors: active) { button[aria-pressed='true'], #overview button[aria-current] { outline: 2px solid Highlight; } }
`;

const HELP: [string, string][] = [
  ['Right, Down, Space, Page Down, click', 'Next step or slide'],
  ['Left, Up, Page Up', 'Back'],
  ['Home, End', 'First and last slide'],
  ['A number, then Enter', 'Go to that slide'],
  ['O', 'All slides'],
  ['S', 'Presenter window with notes and timer'],
  ['Shift and Down or Up', 'Scroll the notes in the presenter window'],
  ['F or F5', 'Full screen'],
  ['B or full stop, W or comma', 'Black or white screen'],
  ['L', 'Laser pointer'],
];

/** The presentation as one HTML file that needs nothing else and loads nothing. */
export function buildPresentation(data: PresentationData, nonce: string): string {
  const button = (action: string, label: string, extra = '') =>
    `<button type="button" data-do="${action}"${extra}>${label}</button>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(data.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main id="stage">
<img id="page-a" alt=""><img id="page-b" alt="">
<div id="links"></div>
<div id="laser" hidden></div>
<div id="blank" hidden></div>
</main>
<nav class="bar controls" aria-label="Presentation">
${button('previous', 'Back')}${button('next', 'Next')}${button('overview', 'All slides')}${button('laser', 'Laser', ' aria-pressed="false"')}${button('presenter', 'Presenter window')}${button('fullscreen', 'Full screen')}${button('help', 'Keys')}
</nav>
<div id="presenter" hidden>
<section id="current" aria-label="Current page"><h2 id="position"></h2></section>
<div class="side">
<section class="next"><h2 id="next-label">Next slide</h2><img id="next" alt=""><div id="next-end" hidden>End of the presentation</div></section>
<section id="time" class="controls" aria-label="Time"><span id="timer" role="timer">00:00</span>${button('timer', 'Start', ' id="timer-toggle"')}${button('timer-reset', 'Reset')}<span id="clock"></span></section>
</div>
<section class="notes controls"><header><h2>Notes</h2>${button('smaller', 'A-', ' aria-label="Smaller notes"')}${button('larger', 'A+', ' aria-label="Larger notes"')}</header><div id="notes" tabindex="0" role="region" aria-label="Notes"></div></section>
<footer class="foot controls">${button('previous', 'Back')}${button('next', 'Next')}${button('overview', 'All slides')}${button('black', 'Black screen')}${button('laser', 'Laser', ' aria-pressed="false"')}</footer>
</div>
<dialog id="overview" aria-label="All slides"></dialog>
<dialog id="help" aria-label="Keys"><h2>Keys</h2><dl>${HELP.map(([key, text]) => `<dt>${key}</dt><dd>${text}</dd>`).join('')}</dl></dialog>
<div id="message" role="alert" hidden></div>
<div id="announce" aria-live="polite"></div>
<script nonce="${nonce}">(${runPresentation.toString()})(${scriptJson(data)}, window);</script>
</body>
</html>
`;
}
