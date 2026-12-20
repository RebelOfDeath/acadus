// Runs the session view of ideation.js in a stubbed browser with fake timers, to check that the page looks at a group session again
// every 15 seconds while it is open and visible, draws new turns and suggestion states in place, keeps what a person is typing, and
// stops when the page is left. Usage: node group_poll_harness.js <ideation.js>. Prints one JSON object of observations.
const fs = require("fs");
const vm = require("vm");

const file = process.argv[2];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Fake time: timers run only when the harness advances the clock.
let now = 0, seq = 0, timers = [];
const fakeSetTimeout = (fn, ms) => { const t = { at: now + (ms || 0), fn, id: ++seq }; timers.push(t); return t.id; };
const fakeClearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
async function advance(ms) {
  const end = now + ms;
  for (;;) {
    const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!due) break;
    timers = timers.filter((t) => t !== due);
    now = due.at;
    due.fn();
    await flush();
  }
  now = end;
}

const els = {};
const node = (extra = {}) => ({ innerHTML: "", value: "", disabled: false, hidden: false, dataset: {}, classList: { add() {}, remove() {} },
  handlers: {}, addEventListener(t, f) { (this.handlers[t] ||= []).push(f); }, append() {}, scrollIntoView() {}, querySelector: () => null, querySelectorAll: () => [], insertAdjacentHTML() {}, remove() {}, closest: () => null,
  contains: () => true, ...extra });
let mounted = false, visibility = "visible";
const visibilityListeners = [];
const document = {
  get visibilityState() { return visibility; },
  getElementById: (id) => (mounted ? els[id] || null : null),
  querySelector: (sel) => (mounted && /^#ix-root\[data-id=/.test(sel) ? els["ix-root"] : null),
  querySelectorAll: () => [],
  createElement: () => node(), head: node(),
  addEventListener: (t, f) => { if (t === "visibilitychange") visibilityListeners.push(f); },
  removeEventListener: (t, f) => { const i = visibilityListeners.indexOf(f); if (i >= 0) visibilityListeners.splice(i, 1); },
};

// What the server says about the session now; the harness changes it between looks.
const P = [{ id: "ada@x.org", name: "Ada" }];
let session, gets = 0, states = 0, failing = null;
const digest = (x) => JSON.stringify([x.total_turns, x.closed, x.suggestions.map((y) => [y.proposal, y.status, y.idea]), x.turn_records]);
const turn = (n, speaker, text, more = {}) => ({ n, speaker, text, at: "2026-10-19T10:00:00Z", ...more });
session = { id: "session-20261019-aaaaaa", title: "Team", frontmatter: { created_at: "2026-10-19T09:00:00Z", kind: "group" }, participants: P,
  turns: [turn(1, "ada@x.org", "Triage bots could cut review latency.")], total_turns: 1, ideas: [], sections: { Notes: "" }, in_progress: false,
  closed: false, shared: true, my_notes: "my own thought", suggestions: [], turn_records: {}, can: { recap: { allowed: true }, close: { allowed: true } } };

const toasts = [];
const ctx = { console, __now: () => now, CSS: { escape: (s) => s }, document, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, Promise, Object, Array, Set, Map, JSON, Math, Date, Number, String,
  encodeURIComponent, decodeURIComponent, URLSearchParams };
ctx.window = ctx;
let registered;
ctx.AcadusExt = { register: (def) => { registered = def; }, ui: {
  esc, enc: encodeURIComponent, can: () => true, ago: () => "now", plural: (n, w, p) => `${n} ${n === 1 ? w : p || `${w}s`}`, usd: (v) => `$${v}`,
  fmtDate: (v) => String(v), md: (t) => esc(t), inline: esc, answerHtml: ({ text }) => ({ html: `<p>${esc(text)}</p>`, cites: [] }),
  link: (id) => esc(id), labelOf: (id) => id, kindOf: () => "paper", href: (id) => `#/paper/${id}`, quote: (q) => esc(q), trunc: (s) => s,
  paperShort: (s) => s, layerTag: () => "", sectionHead: (t) => `<h2>${esc(t)}</h2>`, toast: (m) => toasts.push(m), reload: () => {},
  api: { x: () => ({ get: async (p) => {
    if (failing) { if (p.endsWith("/state")) states++; throw Object.assign(new Error("failed"), { status: failing }); }
    if (p.endsWith("/state")) { states++; return { id: session.id, turns: session.total_turns, closed: session.closed, in_progress: session.in_progress, digest: digest(session) }; }
    if (p.startsWith("/sessions/")) { gets++; return { ...JSON.parse(JSON.stringify(session)), digest: digest(session) }; }
    return {}; },
    post: async () => ({}), put: async () => ({}) }), stream() {}, run() {} } } };
vm.createContext(ctx);
vm.runInContext("Date.now = () => __now()", ctx);          // the page's clock is the fake one
vm.runInContext(fs.readFileSync(file, "utf8"), ctx, { filename: "ideation.js" });

(async () => {
  const out = {};
  const view = await registered.views.session({ rest: session.id, params: new URLSearchParams("") });
  // Mount: the elements the view looks up exist from here on.
  for (const id of ["ix-root", "ix-thread", "ix-meta", "ix-controls", "ix-why", "ix-mine"]) els[id] = node();
  els["ix-root"].dataset = { id: session.id };
  const area = node({ value: "" }), say = node();
  els["ix-say"] = node({ elements: { text: area, say }, requestSubmit() {} });
  els["ix-thread"].innerHTML = view.html.match(/id="ix-thread">([\s\S]*?)<\/div>\s*<form/)?.[1] ?? "";
  mounted = true;
  view.mount();
  out.initial = { html: view.html, turns: (view.html.match(/class="ix-turn/g) || []).length, textareaDisabled: /<textarea name="text"[^>]*disabled/.test(view.html) };
  area.value = "half-typed thought that must survive";
  const looks = () => gets;

  // The person has typed a draft in each box; the page is drawn again from scratch (any reload): both drafts come back.
  for (const f of area.handlers.input || []) f({});
  els["ix-mine"].value = "unsaved private draft";
  for (const f of els["ix-mine"].handlers.input || []) f({ target: els["ix-mine"] });
  const again = await registered.views.session({ rest: session.id, params: new URLSearchParams("") });
  out.reload = { say: again.html.includes(">half-typed thought that must survive</textarea>"), mine: again.html.includes(">unsaved private draft</textarea>") };

  // 14 s: nothing. 15 s: the light state is asked, finds nothing new, and the whole session is not fetched.
  await advance(14000);
  out.before15 = { gets: looks(), states };
  await advance(1000);
  out.quiet = { gets: looks(), states };
  // A teammate speaks: the next look sees the turn count move and fetches the session, drawing it without touching the box.
  session = { ...session, turns: [...session.turns, turn(2, "ben@x.org", "I doubt reviewers would trust a bot.")], total_turns: 2,
    participants: [...P, { id: "ben@x.org", name: "Ben" }],
    suggestions: [{ proposal: "p1", status: "open", turns: [2], patch: { type: "assumption", title: "Reviewers distrust bots", statement: "s" }, can: {} }] };
  await advance(15000);
  out.after15 = { gets: looks(), states, thread: els["ix-thread"].innerHTML, typed: area.value, toasts: [...toasts] };

  // Someone starts speaking: the page says who, only the Say button is disabled, and it looks every 3 s meanwhile.
  session = { ...session, in_progress: { by: "ben@x.org", since: "2026-10-19T10:01:00Z", what: "turn" } };
  await advance(15000);
  out.speaking = { controls: els["ix-controls"].innerHTML, why: els["ix-why"].innerHTML, textDisabled: area.disabled, sayDisabled: say.disabled, typed: area.value };
  const s1 = states;
  await advance(9000);
  out.busyPace = states - s1;
  // Two minutes into the same turn the pace falls back to every 15 s.
  await advance(120000);
  const s2 = states;
  await advance(60000);
  out.slowPace = states - s2;

  // The turn ends, a recap and the suggestion's new state arrive: drawn in place, the Say button is enabled again.
  session = { ...session, in_progress: false, total_turns: 4, turns: [...session.turns, turn(3, "assistant", "Bots are thin.", { reply_to: 2 }),
    turn(4, "assistant", "We lean to a pilot [[turn:1]] but Ben doubts it [[turn:2]].\n\nOpen: trust.", { kind: "recap" })],
    suggestions: [{ proposal: "p1", status: "accepted", idea: "idea-x-aaaaaa", turns: [2], patch: { type: "assumption", title: "Reviewers distrust bots", statement: "s" }, can: {} }] };
  await advance(15000);
  out.after = { thread: els["ix-thread"].innerHTML, textDisabled: area.disabled, sayDisabled: say.disabled, typed: area.value, why: els["ix-why"].innerHTML };

  // A recap of a speaker that is no one: "a recap is being written", with no name.
  session = { ...session, in_progress: { by: null, since: "2026-10-19T10:05:00Z", what: "recap" } };
  await advance(15000);
  out.recapRunning = els["ix-controls"].innerHTML;
  session = { ...session, in_progress: false };
  await advance(15000);

  // Closed by someone: the Say button is disabled with the reason, the box is not.
  session = { ...session, closed: true };
  await advance(15000);
  out.closed = { textDisabled: area.disabled, sayDisabled: say.disabled, why: els["ix-why"].innerHTML, meta: els["ix-meta"].innerHTML, typed: area.value };
  session = { ...session, closed: false };
  await advance(15000);

  // Errors other than 401, 403, 404 slow the page down; it recovers.
  failing = 500;
  const st0 = states;
  await advance(100000);
  out.backoff = states - st0;
  failing = null;
  await advance(120000);
  out.recovered = { sayDisabled: say.disabled };

  // Hidden: no looks. Visible again: one at once.
  visibility = "hidden";
  const g2 = states;
  await advance(60000);
  out.hiddenLooks = states - g2;
  visibility = "visible";
  for (const f of [...visibilityListeners]) f();
  await advance(0);
  await flush();
  out.visibleLooks = states - g2;

  // A 404 (and 403, 401) ends the watch with a reason in the page.
  failing = 404;
  await advance(120000);
  const st1 = states;
  await advance(120000);
  out.gone = { why: els["ix-why"].innerHTML, sayDisabled: say.disabled, more: states - st1, toasts: toasts.slice(-1) };
  failing = null;

  // Left the page: the root is gone, and the watch ends for good.
  mounted = false;
  await advance(20000);
  const g3 = states;
  await advance(120000);
  out.afterLeaving = { looks: states - g3, timers: timers.length, listeners: visibilityListeners.length };
  process.stdout.write(JSON.stringify(out));
})().catch((e) => { process.stderr.write(String(e && e.stack || e)); process.exit(1); });
