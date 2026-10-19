// Runs the web UI's api.js and app.js in a stubbed browser to check that a broken extension script costs only its own
// entries and views. Usage: node page_harness.js <assets dir>. Prints one JSON object of observations.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const dir = process.argv[2];
const el = () => ({ innerHTML: "", textContent: "", hidden: false, dataset: {}, style: {}, append() {}, insertAdjacentHTML() {}, addEventListener() {} });
const els = {};
const listeners = {};
const ctx = {
  console: { error() {}, log() {}, warn() {} },
  location: { hash: "" },
  localStorage: { getItem: () => null, setItem() {} },
  URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, Promise, Object, Array, Map, String, JSON, Math, Date, Number, RegExp, Error,
  document: {
    getElementById: (id) => (els[id] ||= el()),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, body: { dataset: {} }, documentElement: { dataset: {}, removeAttribute() {} },
    activeElement: null, createElement: el, head: el(),
  },
};
ctx.window = ctx;
ctx.addEventListener = (t, f) => { (listeners[t] ||= []).push(f); };
ctx.scrollTo = () => {};
ctx.innerWidth = 1000; ctx.innerHeight = 800;
vm.createContext(ctx);
const run = (code, name) => vm.runInContext(code, ctx, { filename: name });
run(fs.readFileSync(path.join(dir, "api.js"), "utf8"), "api.js");
const stubObject = ctx.AcadusExt;
const realApi = ctx.window.api;

const HOSTILE = 'x#"><button data-action="decide" data-outcome="approved" data-id="ZZZ">INJECTED</button>#c1';
const SESSION = { id: "session-20261019-aaaaaa", title: "S <b>x</b>", frontmatter: { created_at: "2026-01-01T00:00:00Z" }, participants: [{ id: "me@x" }],
  turns: [{ n: 1, speaker: "me@x", text: "hi", at: "2026-01-01T00:00:00Z" }], total_turns: 1, ideas: [], sections: { Notes: "" }, in_progress: false, shared: true,
  suggestions: [{ proposal: "pp1", status: "open", turns: [1], patch: { type: "idea", title: "T1", statement: "S",
    grounding: [{ target: HOSTILE, relation: "supports", evidence: "a quote of enough words here", layer: "local" }] } }],
  turn_records: { 1: { dropped: [{ what: "grounding", label: "T1", target: "nowhere", reason: "the quote is not text the claim holds" }] } } };
const UPSTREAM_IDEA = { id: "idea-up-aaaaaa", layer: "hax", frontmatter: { title: "Up", status: "draft", updated_at: "2026-01-01T00:00:00Z",
    sources: [{ session: "session-20261001-zzzzzz", turns: [1] }], contributed_by: "a@x" },
  current: { version: 1, type: "idea", statement: "S", at: "2026-01-01T00:00:00Z", by: "a@x" }, versions: [], sections: { Notes: "" },
  grounding: [{ target: "t-local", layer: "hax", relation: "supports", state: "accepted", evidence: "a quote of four words or more", kind: "concept", label: "Local one" },
    { target: "t-third", layer: "hax/lab", relation: "supports", state: "accepted", evidence: "a quote of four words or more", kind: "concept", label: "Third one" }],
  suggested_grounding: [], source_sessions: {}, results: [], can: {},
  links: [{ idea: "idea-base-bbbbbb", relation: "derived-from", layer: "hax", title: "Base", status: "draft", exists: true, missing: false }] };
const empty = new Proxy(async () => [], {});
ctx.api = new Proxy({}, { get: (_, k) => k === "overview"
  ? async () => ({ kb: { name: "T", version: "1", root: "/", provider: "claude-cli", model: "m", claude: "1" }, counts: {}, runs: [] })
  : k === "mode" ? "http"
  : k === "x" ? () => ({ get: async (p) => (p.startsWith("/sessions/") ? SESSION : p.startsWith("/ideas/") ? UPSTREAM_IDEA : []), post: async () => ({}), put: async () => ({}) })
  : k === "proposals" ? async () => ({ resolved: [], open: ["prop-memo", "prop-bad", "prop-none", "ideation-suggest", "ideation-ground", "ideation-status", "other-kind", "merge-concepts"].map((kind, i) => (
    { id: `p${i}`, kind, summary: `sum ${i}`, rationale: "why",
      patch: { type: "<b>hypothesis</b>", title: "T <i>1</i>", statement: "S", idea_id: "idea-a-aaaaaa", status: "tested", relation: "supports", target: HOSTILE,
        evidence: "a quote of four words or more", layer: "local", session: "session-20261019-aaaaaa", turns: [2],
        grounding: [{ target: HOSTILE, relation: "supports", evidence: "a quote of four words or more", layer: "local" }] },
      evidence: i === 0 ? [{ paper_id: "result-x-aaaaaa", kind: "result", quote: "q" }, { paper_id: "pap1", quote: "qq" }]
        : i === 5 ? [{ paper_id: "result-y-bbbbbb", kind: "result", quote: "the result says so" }]
        : i === 7 ? [{ paper_id: "result-z-cccccc", kind: "result", quote: "core evidence stays" }] : [], created_by: "me", created_at: "2026-01-01T00:00:00Z" })) })
  : async () => [] });

run(`
AcadusExt.register({ name: "bad", nav: [{ path: "p", label: "<b>Bad</b>" }, { path: 5, label: "x" }, null, { path: "q", label: "Q" }],
  views: { p: () => { throw new Error("boom"); }, q: () => null, r: "not a function", s: () => ({ html: "<i>s</i>", mount() { throw new Error("mount"); } }) } });
AcadusExt.register({ name: "prop", proposals: { "prop-memo": (p) => \`<i>memo \${p.id}</i>\`, "prop-bad": () => { throw new Error("nope"); }, "x": 5, "other-kind": () => "<i>other</i>" } });
AcadusExt.register(null);
AcadusExt.register({ name: "worse", nav: "nope", views: 5 });
AcadusExt.register({ name: "good", nav: [{ path: "", label: "Good" }], views: { "": () => "<p>good front</p>", "memos": ({ rest }) => \`<p>memos \${rest}</p>\` } });
`, "ext.js");

run(fs.readFileSync(path.join(dir, "..", "..", "ideation", "pages", "ideation.js"), "utf8"), "ideation.js");
run(fs.readFileSync(path.join(dir, "app.js"), "utf8"), "app.js");
const tick = () => new Promise((r) => setTimeout(r, 20));
const out = {};
async function visit(hash) {
  ctx.location.hash = hash;
  for (const f of listeners.hashchange || []) f();
  await tick();
  return els.main.innerHTML;
}
(async () => {
  await tick();
  out.sameObject = ctx.AcadusExt === stubObject && typeof ctx.AcadusExt.ui.esc === "function" && ctx.AcadusExt.pending.length === 0;
  out.rail = els.rail.innerHTML;
  out.throwing = await visit("#/x/bad/p");
  out.nullView = await visit("#/x/bad/q");
  out.mountThrows = await visit("#/x/bad/s");
  out.notAFunction = await visit("#/x/bad/r");
  out.protoKey = await visit("#/x/bad/__proto__");
  out.prefix = await visit("#/x/good/memos/a");
  out.front = await visit("#/x/good");
  out.review = await visit("#/review");
  out.session = await visit("#/x/ideation/session/session-20261019-aaaaaa?turn=1");
  out.upstreamIdea = await visit("#/x/ideation/idea/idea-up-aaaaaa?layer=hax");
  out.lost = await new Promise((resolve) => {
    ctx.EventSource = class { static CLOSED = 2; constructor() { this.readyState = 2; setTimeout(() => this.onerror(), 0); } addEventListener() {} close() {} };
    const seen = [];
    realApi.stream("gone", (ev) => seen.push(ev), () => resolve({ lost: true, seen }));
    setTimeout(() => resolve({ lost: false, seen }), 200);
  });
  out.core = await visit("#/papers");
  out.coreRailAfter = els.rail.innerHTML.includes("Today") && els.rail.innerHTML.includes("Papers");
  out.before = await visit("#/x/late/p");
  ctx.AcadusExt.register({ name: "late", nav: [{ path: "p", label: "Late" }], views: { p: () => "<p>late view</p>" } });
  await tick();
  out.afterRegister = els.main.innerHTML;
  out.lateRail = els.rail.innerHTML.includes("Late");
  console.log = undefined;
  process.stdout.write(JSON.stringify(out));
})();
