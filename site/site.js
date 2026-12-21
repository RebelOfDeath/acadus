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
  // Every drawn line gets its own length, so it can be drawn in from nothing.
  document.querySelectorAll(".ill .draw").forEach((p, i) => {
    try { p.style.setProperty("--len", Math.ceil(p.getTotalLength()) + 1); } catch (_) {}
    if (!p.style.getPropertyValue("--k")) p.style.setProperty("--k", i % 9);
  });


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
    nodeEls.forEach((n, k) => { n.classList.toggle("on", k === i); n.classList.toggle("done", k < i); });
    ills.forEach((g, k) => g.classList.toggle("on", k === i));
    const label = String(i + 1);
    if (reduced) { stageN.textContent = label; stageW.textContent = names[i]; return; }
    stageW.classList.add("swap");
    setTimeout(() => { stageN.textContent = label; stageW.textContent = names[i]; stageW.classList.remove("swap"); }, 180);
  }

  // The research loop diagram draws itself as it scrolls through the screen: the stages from left to
  // right with the arrows between them, then the three lines back to Ideation with their labels, then
  // "new questions" back to Literature. Scrolling back undraws it. With reduced motion it stays drawn.
  const map = document.querySelector(".loopmap");
  const mapParts = [];
  if (map && !reduced) {
    const words = [...map.querySelectorAll(".row text")];
    const forward = [...map.querySelectorAll(".flow .draw:not(.back):not(.new)")];
    const backs = [...map.querySelectorAll(".flow .back")];
    const fresh = map.querySelector(".flow .new");
    const notes = [...map.querySelectorAll(".note:not(.signal)")];
    const signal = map.querySelector(".note.signal");
    const add = (node, a, b) => {
      const part = { node, a, b, path: node.tagName === "path" };
      if (part.path) {
        part.len = Math.ceil(node.getTotalLength()) + 1;
        part.marker = node.getAttribute("marker-end");
        node.style.strokeDasharray = part.len;
      }
      mapParts.push(part);
    };
    words.forEach((w, i) => {
      add(w, i * 0.07, i * 0.07 + 0.06);
      if (forward[i]) add(forward[i], i * 0.07 + 0.035, i * 0.07 + 0.075);
    });
    backs.forEach((p, i) => {
      const a = 0.44 + i * 0.1;
      add(p, a, a + 0.14);
      if (notes[i]) add(notes[i], a + 0.1, a + 0.16);
    });
    if (fresh) add(fresh, 0.78, 0.95);
    if (signal) add(signal, 0.92, 1);
  }
  function drawMap() {
    if (!mapParts.length) return;
    const vh = innerHeight;
    const r = map.getBoundingClientRect();
    // 0 when the diagram's top reaches 90% of the screen height, 1 when it reaches 30%.
    const p = Math.min(1, Math.max(0, (vh * 0.9 - r.top) / (vh * 0.6)));
    for (const part of mapParts) {
      const t = Math.min(1, Math.max(0, (p - part.a) / (part.b - part.a)));
      if (part.path) {
        part.node.style.strokeDashoffset = (part.len * (1 - t)).toFixed(1);
        // The arrowhead appears when its line arrives.
        if (t >= 0.999) part.node.setAttribute("marker-end", part.marker);
        else part.node.removeAttribute("marker-end");
      } else {
        part.node.style.opacity = t.toFixed(3);
        part.node.style.transform = `translateY(${((1 - t) * 10).toFixed(1)}px)`;
      }
    }
  }

  // Scroll-linked values: the hero's drift, the ring, and the active step.
  let ticking = false;
  function frame() {
    ticking = false;
    const vh = innerHeight;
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
    drawMap();
  }
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } }, { passive: true });
  addEventListener("resize", frame);
  // ?at=<fraction> jumps to that point of the page, for screenshots and review.
  const at = parseFloat(new URLSearchParams(location.search).get("at"));
  if (at >= 0 && at <= 1) { root.style.scrollBehavior = "auto"; scrollTo(0, at * (root.scrollHeight - innerHeight)); }
  frame();
})();
