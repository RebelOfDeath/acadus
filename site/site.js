// Scroll behaviour for the landing page. Without JavaScript every section is plain, readable text
// and every diagram is fully drawn.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const svg = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(svg, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  };
  root.classList.add("js");
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("ready")));

  // Generated parts of the diagrams.
  // The sweep inside the ring: 3 settings by 5 seeds, one run that failed.
  const sweep = document.querySelector('.ill[data-i="3"]');
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
    const cell = el("rect", { class: "cell" + (r === 1 && c === 3 ? " fail" : ""), x: 138 + c * 26, y: 150 + r * 26, width: 18, height: 18 }, sweep);
    cell.style.setProperty("--c", r * 5 + c);
  }
  // The runs box on the idea trail.
  const tgrid = document.querySelector(".t-grid");
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) el("rect", { x: 962 + c * 20, y: 238 + r * 18, width: 13, height: 11 }, tgrid);
  // The decision graph: proposals, a verdict on each, and a commit for each accepted one.
  const gate = document.querySelector(".gate");
  const props = [["a plan", true], ["a refactor", true], ["a status change", false], ["a result", true], ["a rewrite", true]];
  props.forEach(([label, ok], k) => {
    const x = 330 + k * 192;
    const g = el("g", { class: "chip" }, gate); g.style.setProperty("--k", k);
    el("rect", { x: x - 82, y: 26, width: 164, height: 38 }, g);
    el("text", { x, y: 50 }, g).textContent = label;
    const drop = el("path", { class: "draw drop" + (ok ? "" : " rejected"), d: ok ? `M${x} 64 V278` : `M${x} 64 V150` }, gate);
    drop.style.setProperty("--k", k + 3);
    const v = el("text", { class: "verdict " + (ok ? "yes" : "no"), x: x + 22, y: 158 }, gate);
    v.style.setProperty("--k", k); v.textContent = ok ? "✓" : "✕";
    if (ok) { const c = el("circle", { class: "commit", cx: x, cy: 288, r: 9 }, gate); c.style.setProperty("--k", k); }
  });

  // Every drawn line gets its own length, so it can be drawn in from nothing.
  document.querySelectorAll(".draw").forEach((p, i) => {
    try { p.style.setProperty("--len", Math.ceil(p.getTotalLength()) + 1); } catch (_) {}
    if (!p.style.getPropertyValue("--k")) p.style.setProperty("--k", i % 9);
  });

  // Diagrams draw themselves when they come into view.
  const drawObs = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("drawn"); drawObs.unobserve(e.target); } });
  }, { threshold: .28 });
  document.querySelectorAll(".loopmap, .trail, .gate").forEach((d) => drawObs.observe(d));

  // The ring: one node per stage, the stage name, and the stage's illustration.
  const names = ["Literature", "Ideation", "Implementation", "Experiments", "Analysis", "Writing", "New questions"];
  const short = ["Lit", "Idea", "Code", "Runs", "Result", "Paper", "Next"];
  const nodes = document.querySelector(".ring .nodes");
  names.forEach((_, i) => {
    const a = -Math.PI / 2 + (i / names.length) * Math.PI * 2;
    const g = el("g", { class: "node" }, nodes);
    el("circle", { cx: 200 + 150 * Math.cos(a), cy: 200 + 150 * Math.sin(a), r: 9 }, g);
    const t = el("text", {
      x: 200 + 182 * Math.cos(a), y: 204 + 182 * Math.sin(a),
      "text-anchor": Math.abs(Math.cos(a)) < .2 ? "middle" : Math.cos(a) > 0 ? "start" : "end",
    }, g);
    t.textContent = short[i];
  });
  const nodeEls = [...nodes.children];
  const ills = [...document.querySelectorAll(".ill")];
  const stageN = document.querySelector(".stage-n");
  const stageW = document.querySelector(".stage-w");
  const steps = [...document.querySelectorAll(".step")];
  const loop = document.querySelector(".loop");
  let current = -1;

  function setStage(i) {
    if (i === current) return;
    current = i;
    steps.forEach((s, k) => s.classList.toggle("on", k === i));
    nodeEls.forEach((n, k) => { n.classList.toggle("on", k === i); n.classList.toggle("done", k < i); });
    ills.forEach((g, k) => g.classList.toggle("on", k === i));
    const label = String(i + 1).padStart(2, "0");
    if (reduced) { stageN.textContent = label; stageW.textContent = names[i]; return; }
    stageW.classList.add("swap");
    setTimeout(() => { stageN.textContent = label; stageW.textContent = names[i]; stageW.classList.remove("swap"); }, 180);
  }

  // Scroll-linked values: reading progress, the hero's drift, the ring, and the active step.
  let ticking = false;
  function frame() {
    ticking = false;
    const vh = innerHeight;
    const max = root.scrollHeight - vh;
    root.style.setProperty("--read", max > 0 ? (scrollY / max).toFixed(4) : 0);
    root.style.setProperty("--squeeze", Math.min(1, scrollY / vh).toFixed(3));
    const r = loop.getBoundingClientRect();
    const span = r.height - vh;
    loop.style.setProperty("--loop", Math.min(1, Math.max(0, -r.top / (span > 0 ? span : 1))).toFixed(4));
    let best = 0, bestDist = Infinity;
    steps.forEach((s, k) => {
      const b = s.getBoundingClientRect();
      const d = Math.abs(b.top + b.height / 2 - vh / 2);
      if (d < bestDist) { bestDist = d; best = k; }
    });
    setStage(best);
  }
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } }, { passive: true });
  addEventListener("resize", frame);
  // ?at=<fraction> jumps to that point of the page, for screenshots and review.
  const at = parseFloat(new URLSearchParams(location.search).get("at"));
  if (at >= 0 && at <= 1) { root.style.scrollBehavior = "auto"; scrollTo(0, at * (root.scrollHeight - innerHeight)); }
  frame();
})();
