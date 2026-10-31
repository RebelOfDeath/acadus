// Scroll behaviour for the landing page. Without JavaScript every section is plain, readable text.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  root.classList.add("js");
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("ready")));

  // The loop: one node per stage around the ring, and the sticky stage name.
  const names = ["Literature", "Ideation", "Implementation", "Experiments", "Analysis", "Writing", "New questions"];
  const short = ["Lit", "Idea", "Code", "Runs", "Result", "Paper", "Next"];
  const nodes = document.querySelector(".ring .nodes");
  const svg = "http://www.w3.org/2000/svg";
  names.forEach((_, i) => {
    const a = -Math.PI / 2 + (i / names.length) * Math.PI * 2;
    const g = document.createElementNS(svg, "g");
    g.setAttribute("class", "node");
    const c = document.createElementNS(svg, "circle");
    c.setAttribute("cx", 200 + 150 * Math.cos(a));
    c.setAttribute("cy", 200 + 150 * Math.sin(a));
    c.setAttribute("r", 9);
    const t = document.createElementNS(svg, "text");
    const out = 182;
    t.setAttribute("x", 200 + out * Math.cos(a));
    t.setAttribute("y", 204 + out * Math.sin(a));
    t.setAttribute("text-anchor", Math.abs(Math.cos(a)) < .2 ? "middle" : Math.cos(a) > 0 ? "start" : "end");
    t.textContent = short[i];
    g.append(c, t);
    nodes.append(g);
  });
  const nodeEls = [...nodes.children];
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
    const label = String(i + 1).padStart(2, "0");
    if (reduced) { stageN.textContent = label; stageW.textContent = names[i]; return; }
    stageW.classList.add("swap");
    setTimeout(() => { stageN.textContent = label; stageW.textContent = names[i]; stageW.classList.remove("swap"); }, 180);
  }

  // Generic reveal for the trace chain and the principles.
  const reveal = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) e.target.classList.add("on"); });
  }, { rootMargin: "0px 0px -18% 0px" });
  document.querySelectorAll(".link, [data-reveal]").forEach((el) => reveal.observe(el));

  // Scroll-linked values: reading progress, the hero's squeeze, the ring, and the active step.
  let ticking = false;
  function frame() {
    ticking = false;
    const vh = innerHeight;
    const max = root.scrollHeight - vh;
    root.style.setProperty("--read", max > 0 ? (scrollY / max).toFixed(4) : 0);
    root.style.setProperty("--squeeze", Math.min(1, scrollY / vh).toFixed(3));

    const r = loop.getBoundingClientRect();
    const span = r.height - vh;
    const p = Math.min(1, Math.max(0, -r.top / (span > 0 ? span : 1)));
    loop.style.setProperty("--loop", p.toFixed(4));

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
