// Runs the web UI's api.js and app.js in a stubbed browser to check that a broken extension script costs only its own
// entries and views. Usage: node page_harness.js <assets dir>. Prints one JSON object of observations.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const dir = process.argv[2];
const el = () => { const o = { innerHTML: "", textContent: "", hidden: false, dataset: {}, style: {}, classes: [], scrolled: false, append() {}, insertAdjacentHTML() {}, addEventListener() {},
  scrollIntoView() { o.scrolled = true; } };
  o.classList = { add: (c) => o.classes.push(c), remove() {}, toggle() {}, contains: (c) => o.classes.includes(c) };
  return o; };
const els = {};
const listeners = {};
const ctx = {
  console: { error() {}, log() {}, warn() {} },
  location: { hash: "" }, CSS: { escape: (s) => String(s) },
  localStorage: { getItem: () => null, setItem() {} },
  URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, Promise, Object, Array, Map, String, JSON, Math, Date, Number, RegExp, Error,
  document: {
    getElementById: (id) => (els[id] ||= el()),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}, body: { dataset: {} }, documentElement: { dataset: {}, removeAttribute() {} },
    activeElement: null, createElement: el, head: el(),
  },
};
const shells = [];
if (process.argv[3] === "phone") ctx.AcadusPhone = { is: () => true, onChange() {}, layout() {}, restore() {}, shell: (s) => shells.push(s) };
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
const UPSTREAM_IDEA = { id: "idea-up-aaaaaa", layer: "hall", frontmatter: { title: "Up", status: "draft", updated_at: "2026-01-01T00:00:00Z",
    sources: [{ session: "session-20261001-zzzzzz", turns: [1] }], contributed_by: "a@x" },
  current: { version: 1, type: "idea", statement: "S", at: "2026-01-01T00:00:00Z", by: "a@x" }, versions: [], sections: { Notes: "" },
  grounding: [{ target: "t-local", layer: "hall", relation: "supports", state: "accepted", evidence: "a quote of four words or more", kind: "concept", label: "Local one" },
    { target: "t-third", layer: "hall/lab", relation: "supports", state: "accepted", evidence: "a quote of four words or more", kind: "concept", label: "Third one" }],
  suggested_grounding: [], source_sessions: {}, results: [], can: {},
  links: [{ idea: "idea-base-bbbbbb", relation: "derived-from", layer: "hall", title: "Base", status: "draft", exists: true, missing: false }] };
const CLAIM_PAPER = { id: "pap-claim", layer: null, frontmatter: { title: "P", authors: [], challenges: [], concepts: [], cites: [], related_work: [], delta: [], year: 2024, claims: [{ id: "pap-claim#c3", text: "claim three", kind: "finding", strength: "strong", evidence: "a quote", location: "p1" }],
    extraction: { status: "full", stages: { card: true } } }, sections: {}, also_in: [] };
const BAD = '<img src=x onerror=alert(1)>';
const TRAJECTORY = { status: "success", total: 7, idea: { id: "idea-t-aaaaaa", title: `T ${BAD}`, status: "tested", version: 2 }, events: [
  { at: "2026-01-01T00:00:00Z", kind: "version", version: 1, type: "idea", statement: `first ${BAD}`, by: "a@x" },
  { at: "2026-01-02T00:00:00Z", kind: "grounding", target: "p1#c3", layer: "local", relation: "supports", evidence: `a quote of enough words ${BAD}`, by: "a@x" },
  { at: "2026-01-03T00:00:00Z", kind: "session", session: "session-20260103-aaaaaa", title: `Talk ${BAD}`, turns: [{ n: 2, speaker: "a@x", at: "2026-01-03T00:00:00Z" }], missing: false },
  { at: "2026-01-04T00:00:00Z", kind: "related-idea", layer: "local", direction: "ancestor", relations: ["derived-from"], idea: "idea-base-bbbbbb", title: `Base ${BAD}`, status: "draft", depth: 1, missing: false },
  { at: "2026-01-05T00:00:00Z", kind: "result", result: "result-r-cccccc", outcome: "supports", statement: `It held ${BAD}`, version: 2, orphaned: false,
    runs: [{ ref: "run-1", exit_code: 0, at: null, commit: "abc", dirty: true, reproducible: false, failed: false }, { ref: "run-2", exit_code: 1, commit: null, dirty: false, reproducible: false, failed: true }] },
  { at: "2026-01-06T00:00:00Z", kind: "status", outcome: "approved", status: "tested", previous: "draft", proposal: "p-1", proposed_by: "a@x", note: `ok ${BAD}` },
  { at: "2026-01-07T00:00:00Z", kind: "session", session: "session-20260107-zzzzzz", title: null, turns: [], missing: true }] };
const RESULT = { kind: "result", id: "result-r-cccccc", tests: "idea-t-aaaaaa@2", outcome: "contradicts", statement: `Did not hold ${BAD}`, orphaned: false,
  frontmatter: { created_at: "2026-01-05T00:00:00Z" }, idea: { id: "idea-t-aaaaaa", title: `T ${BAD}`, status: "tested", current_version: 3, statement_tested: `v2 ${BAD}` },
  runs: [{ ref: "run-1", script: "train.py", exit_code: 0, at: "2026-01-05T00:00:00Z", duration_ms: 4200, reproducibility: { reproducible: false, commit: "abcdef0123456789", dirty: true, failed: false, note: `Produced with uncommitted changes ${BAD}` } },
    { ref: "run-2", exit_code: 1, reproducibility: { reproducible: false, commit: null, dirty: false, failed: true, note: "This run failed." } }] };
const empty = new Proxy(async () => [], {});
ctx.api = new Proxy({}, { get: (_, k) => k === "overview"
  ? async () => ({ kb: { name: "T", version: "1", root: "/", provider: "claude-cli", model: "m", claude: "1" }, counts: {}, runs: [] })
  : k === "mode" ? "http"
  : k === "get" ? async (id) => (id === "pap-claim" ? CLAIM_PAPER : [])
  : k === "neighbors" ? async (id) => (id === "pap-claim" || id.startsWith("pap-claim#") ? { nodes: [], edges: [] } : [])
  : k === "x" ? () => ({ get: async (p) => (p.endsWith("/trajectory") ? TRAJECTORY : p.startsWith("/results/") ? RESULT : p.startsWith("/sessions/") ? SESSION : p.startsWith("/ideas/") ? UPSTREAM_IDEA : []), post: async () => ({}), put: async () => ({}) })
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
  out.shell = shells.at(-1);
  out.throwing = await visit("#/x/bad/p");
  out.nullView = await visit("#/x/bad/q");
  out.mountThrows = await visit("#/x/bad/s");
  out.notAFunction = await visit("#/x/bad/r");
  out.protoKey = await visit("#/x/bad/__proto__");
  out.prefix = await visit("#/x/good/memos/a");
  out.front = await visit("#/x/good");
  out.review = await visit("#/review");
  out.session = await visit("#/x/ideation/session/session-20261019-aaaaaa?turn=1");
  out.upstreamIdea = await visit("#/x/ideation/idea/idea-up-aaaaaa?layer=hall");
  out.trajectory = await visit("#/x/ideation/idea/idea-t-aaaaaa/trajectory");
  out.resultPage = await visit("#/x/ideation/result/result-r-cccccc");
  out.lost = await new Promise((resolve) => {
    ctx.EventSource = class { static CLOSED = 2; constructor() { this.readyState = 2; setTimeout(() => this.onerror(), 0); } addEventListener() {} close() {} };
    const seen = [];
    realApi.stream("gone", (ev) => seen.push(ev), () => resolve({ lost: true, seen }));
    setTimeout(() => resolve({ lost: false, seen }), 200);
  });
  // a claim link opens its paper with that claim highlighted, and every core id links where main's href did
  const ui = ctx.AcadusExt.ui;
  out.claimHref = ui.href("pap-claim#c3", "claim");
  out.claimHrefLayer = ui.href("pap-claim#c3", "claim", "hall");
  out.claimHrefHostile = ui.href(HOSTILE, "claim");
  const mainHref = (id, kind, layer) => {
    const lq = layer && layer !== "local" ? `layer=${encodeURIComponent(layer)}` : "";
    const enc = encodeURIComponent;
    if (kind === "claim") { const [p, c] = id.split("#"); return `#/paper/${enc(p)}?claim=${c}${lq ? `&${lq}` : ""}`; }
    const path = kind === "concept" ? `#/concept/${enc(id)}` : kind === "challenge" ? `#/challenge/${enc(id)}` : `#/paper/${enc(id)}`;
    return lq ? `${path}?${lq}` : path;
  };
  out.hrefDiffs = [];
  for (const [id, kind] of [["lovelace2024trust-5nqmw5", "paper"], ["trust-calibration", "concept"], ["over-reliance", "challenge"], ["lovelace2024trust-5nqmw5#c1", "claim"],
      ["smith2020x-abc123#c12", "claim"], ["a.b_c-d#c7", "claim"]]) {
    for (const layer of [undefined, "local", "hall", "hall/lab"]) {
      const want = mainHref(id, kind, layer === undefined ? "" : layer), got = ui.href(id, kind, layer === undefined ? "" : layer);
      if (want !== got) out.hrefDiffs.push([id, kind, layer, want, got]);
    }
  }
  out.claimPage = await visit(out.claimHref);
  out.claimEl = els["claim-c3"] ? { classes: els["claim-c3"].classes, scrolled: els["claim-c3"].scrolled } : null;
  out.recordShell = shells.at(-1);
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
