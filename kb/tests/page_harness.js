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
  console: { error() {}, log() {} },
  location: { hash: "" },
  localStorage: { getItem: () => null, setItem() {} },
  URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, Promise, Object, Array, Map, String, JSON, Math, Date, Number, RegExp, Error,
  document: {
    getElementById: (id) => (els[id] ||= el()),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, body: { dataset: {} }, documentElement: { dataset: {}, removeAttribute() {} },
    activeElement: null, createElement: el,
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

const empty = new Proxy(async () => [], {});
ctx.api = new Proxy({}, { get: (_, k) => k === "overview"
  ? async () => ({ kb: { name: "T", version: "1", root: "/", provider: "claude-cli", model: "m", claude: "1" }, counts: {}, runs: [] })
  : k === "mode" ? "http" : async () => [] });

run(`
AcadusExt.register({ name: "bad", nav: [{ path: "p", label: "<b>Bad</b>" }, { path: 5, label: "x" }, null, { path: "q", label: "Q" }],
  views: { p: () => { throw new Error("boom"); }, q: () => null, r: "not a function", s: () => ({ html: "<i>s</i>", mount() { throw new Error("mount"); } }) } });
AcadusExt.register(null);
AcadusExt.register({ name: "worse", nav: "nope", views: 5 });
AcadusExt.register({ name: "good", nav: [{ path: "", label: "Good" }], views: { "": () => "<p>good front</p>", "memos": ({ rest }) => \`<p>memos \${rest}</p>\` } });
`, "ext.js");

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
