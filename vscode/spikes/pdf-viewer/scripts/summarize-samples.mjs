#!/usr/bin/env node
// Summarises a run directory: RSS of the webview renderer at each marker and around hide/show events,
// the open times from events.jsonl, and the benchmark results.
//
// The webview renderer is the renderer process whose RSS grew most between the baseline and its peak.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const dir = process.argv[2];
const read = (f) => (existsSync(`${dir}/${f}`) ? readFileSync(`${dir}/${f}`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const samples = read('samples.jsonl');
const events = read('events.jsonl');
const base = samples.find((r) => r.label === 'baseline') ?? samples[0];
const growth = {};
for (const s of samples) for (const p of s.procs) if (p.type === 'renderer') growth[p.pid] = Math.max(growth[p.pid] ?? 0, p.rssMB - (base.procs.find((q) => q.pid === p.pid)?.rssMB ?? 0));
const wv = Number(Object.entries(growth).sort((a, b) => b[1] - a[1])[0]?.[0]);
const at = (t) => {
  const s = samples.reduce((best, x) => (Math.abs(x.t - t) < Math.abs(best.t - t) ? x : best), samples[0]);
  const p = s.procs.find((q) => q.pid === wv);
  return p ? p.rssMB : null;
};
const t0 = events[0]?.t ?? samples[0].t;
const out = { webviewPid: wv, markers: {}, timeline: [] };
for (const s of samples.filter((x) => x.label)) out.markers[s.label] = s.procs.find((p) => p.pid === wv)?.rssMB ?? null;
const hidden = events.find((e) => e.kind === 'hidden');
const showing = events.find((e) => e.kind === 'showing');
if (hidden && showing) {
  for (const dt of [-1000, 2000, 10000, 20000, 28000, 35000, 44000]) out.timeline.push({ afterHiddenS: dt / 1000, webviewMB: at(hidden.t + dt) });
  out.timeline.push({ afterShowingS: 3, webviewMB: at(showing.t + 3000) });
}
out.peakWebviewMB = Math.max(...samples.map((s) => s.procs.find((p) => p.pid === wv)?.rssMB ?? 0));
for (const k of ['open-done', 'shown-done', 'recompile-done', 'forward-done']) for (const e of events.filter((x) => x.kind === k)) out[`${k}:${e.name}`] = e.ms;
console.log(JSON.stringify(out, null, 1));
for (const f of readdirSync(dir).filter((x) => x.startsWith('bench-'))) {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  console.log(f, JSON.stringify({ fps: d.fps, p95: d.frameMs.p95, max: d.frameMs.max, over33: d.framesOver33ms, blankFrames: d.blankFrames, pages: d.pagesRendered, renderP50: d.renderMs.p50, renderP95: d.renderMs.p95, canvasMB: d.canvasMB, alive: d.canvasesAlive }));
}
