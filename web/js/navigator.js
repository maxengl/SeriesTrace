// SPDX-License-Identifier: MIT
/* SeriesTrace – navigator: the whole time range in miniature, the displayed section can be moved */
'use strict';

const NAV = {
  cv: $('cNav'), ctx: $('cNav').getContext('2d'),
  cache: document.createElement('canvas'), sig: '', size: { w: 0, h: 0, dpr: 1 },
  drag: null, raf: 0, ids: new WeakMap(), nextId: 1,
};

/** Stable id per value array – changes when filters are recalculated or data are reloaded */
function navArrId(a) {
  if (!a) return 0;
  let id = NAV.ids.get(a);
  if (!id) { id = NAV.nextId++; NAV.ids.set(a, id); }
  return id;
}

function navResize() {
  const r = $('navWrap').getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  NAV.size = { w: r.width, h: r.height, dpr };
  NAV.cv.width = Math.round(r.width * dpr); NAV.cv.height = Math.round(r.height * dpr);
  NAV.sig = '';
  navSchedule();
}

/* drawing area: same left/right edge as the chart so that points in time line up*/
const navX0 = () => S.plot.x, navW = () => Math.max(10, NAV.size.w - S.plot.x - 18);
const navXOf = (t) => navX0() + (t - S.full.t0) / ((S.full.t1 - S.full.t0) || 1) * navW();
const navTOf = (x) => S.full.t0 + (x - navX0()) / navW() * ((S.full.t1 - S.full.t0) || 1);

/** Background (all visible curves, each normalised to full height) – only redrawn when data/colours/size change */
function navRenderCache() {
  const { w, h, dpr } = NAV.size, cv = NAV.cache;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#fafafa'; ctx.fillRect(0, 0, w, h);
  if (!S.full) return;
  const x0 = navX0(), W = navW(), TM = 4, H = h - 8, cols = Math.ceil(W);
  const k = W / ((S.full.t1 - S.full.t0) || 1);
  const mn = new Float64Array(cols + 1), mx = new Float64Array(cols + 1);
  ctx.lineWidth = 1; ctx.globalAlpha = 0.75;
  for (const c of visCurves()) {
    const src = c.ov || { t: c.t, v: dv(c) };       // work-file curves: overview of the whole range
    const t = src.t, v = src.v, n = t.length;
    // min/max per pixel column – one pass over all values
    mn.fill(Infinity); mx.fill(-Infinity);
    let lo = Infinity, hi = -Infinity;
    const lod = LOD.get(t, v, c.dt), L = lod && LOD.level(lod, (S.full.t1 - S.full.t0) / cols);
    if (L) {                                         // many values: from the detail levels (fast)
      for (let j = 0; j < L.n; j++) {
        const col = Math.min(cols, Math.max(0, ((lod.origin + (L.idx[j] + 0.5) * L.w - S.full.t0) * k) | 0));
        if (L.mn[j] < mn[col]) mn[col] = L.mn[j]; if (L.mx[j] > mx[col]) mx[col] = L.mx[j];
        if (L.mn[j] < lo) lo = L.mn[j]; if (L.mx[j] > hi) hi = L.mx[j];
      }
    } else for (let i = 0; i < n; i++) {
      const y = v[i];
      if (y !== y) continue;
      const col = Math.min(cols, Math.max(0, ((t[i] - S.full.t0) * k) | 0));
      if (y < mn[col]) mn[col] = y; if (y > mx[col]) mx[col] = y;
      if (y < lo) lo = y; if (y > hi) hi = y;
    }
    if (!(lo <= hi)) continue;
    const span = hi - lo || 1, yOf = (val) => TM + (1 - (val - lo) / span) * H;
    ctx.strokeStyle = c.color; ctx.beginPath();
    // connect neighbouring columns; break the line only at real data gaps (sparse data stays a line)
    const gapCols = Math.max(1.5, (S.opt.gaps && c.dt ? c.dt * 10 : Infinity) * k);
    let last = -Infinity;
    for (let col = 0; col <= cols; col++) {
      if (mn[col] === Infinity) continue;
      const x = x0 + col + 0.5;
      if (col - last > gapCols) ctx.moveTo(x, yOf(mx[col])); else ctx.lineTo(x, yOf(mx[col]));
      ctx.lineTo(x, yOf(mn[col]));
      last = col;
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function navSignature() {
  if (!S.full) return 'leer';
  return [NAV.size.w, NAV.size.h, S.plot.x, S.full.t0, S.full.t1,
    ...visCurves().map((c) => `${c.id}:${c.color}:${navArrId(c.ov ? c.ov.v : dv(c))}`)].join('|');
}

function navDraw() {
  NAV.raf = 0;
  const { w, h, dpr } = NAV.size, ctx = NAV.ctx;
  if (!w) return;
  const sig = navSignature();
  if (sig !== NAV.sig) { NAV.sig = sig; navRenderCache(); }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, NAV.cv.width, NAV.cv.height);
  ctx.drawImage(NAV.cache, 0, 0);
  if (!S.full || !S.view) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const x0 = navX0(), W = navW();
  const a = Math.max(x0, Math.min(x0 + W, navXOf(S.view.t0))), b = Math.max(x0, Math.min(x0 + W, navXOf(S.view.t1)));
  const bw = Math.max(3, b - a), ba = Math.min(a, x0 + W - bw);
  // darken outside the section
  ctx.fillStyle = 'rgba(245,245,245,0.78)';
  ctx.fillRect(0, 0, ba, h); ctx.fillRect(ba + bw, 0, w - ba - bw, h);
  ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5;
  ctx.strokeRect(ba + 0.75, 1, bw - 1.5, h - 2);
  // handles at the edges
  ctx.fillStyle = '#111';
  for (const x of [ba, ba + bw]) { roundRect(ctx, x - 2.5, h / 2 - 8, 5, 16, 2); ctx.fill(); }
  // frame of the drawing area
  ctx.strokeStyle = '#d8d8d8'; ctx.lineWidth = 1;
  ctx.strokeRect(x0 + 0.5, 0.5, W - 1, h - 1);
}
function navSchedule() { if (!NAV.raf) NAV.raf = requestAnimationFrame(navDraw); }

/* ------------------------------------------------------------------ mouse */
function navHit(x) {
  const a = navXOf(S.view.t0), b = navXOf(S.view.t1);
  if (Math.abs(x - a) <= 6) return 'l';
  if (Math.abs(x - b) <= 6) return 'r';
  if (x > a && x < b) return 'move';
  return null;
}
/** Keep the section within the data (in the navigator it must not stick out over the edge) */
function navClamp(t0, t1) {
  const F = S.full, span = t1 - t0;
  if (span < F.t1 - F.t0) {
    if (t0 < F.t0) { t0 = F.t0; t1 = t0 + span; }
    if (t1 > F.t1) { t1 = F.t1; t0 = t1 - span; }
  } else { t0 = F.t0; t1 = F.t1; }
  return [t0, t1];
}
function navSetView(t0, t1) { setView(...navClamp(t0, t1)); }
NAV.cv.addEventListener('pointerdown', (e) => {
  if (!S.full || !S.view || e.button !== 0) return;
  e.preventDefault();
  NAV.cv.setPointerCapture(e.pointerId);
  pushHist(true);
  let hit = navHit(e.offsetX);
  if (!hit) {                                   // clicked beside it: move the section there and keep dragging
    const span = S.view.t1 - S.view.t0, tm = navTOf(e.offsetX);
    const [a, b] = navClamp(tm - span / 2, tm + span / 2);
    Motion.glide(a, b);                         // the frame glides to the click position
    NAV.drag = { mode: 'move', x0: e.offsetX, v0: { t0: a, t1: b } };
    NAV.cv.style.cursor = 'grabbing';
    return;
  }
  NAV.drag = { mode: hit, x0: e.offsetX, v0: { ...S.view } };
  if (hit === 'move') NAV.cv.style.cursor = 'grabbing';
});
NAV.cv.addEventListener('pointermove', (e) => {
  if (!S.full || !S.view) return;
  const d = NAV.drag;
  if (!d) { const h = navHit(e.offsetX); NAV.cv.style.cursor = h === 'l' || h === 'r' ? 'ew-resize' : h === 'move' ? 'grab' : 'pointer'; return; }
  const dt = (e.offsetX - d.x0) / navW() * (S.full.t1 - S.full.t0), minSpan = 1000;
  if (d.mode === 'move') { if (!dt) return; NAV.cv.style.cursor = 'grabbing'; navSetView(d.v0.t0 + dt, d.v0.t1 + dt); }
  else if (d.mode === 'l') setView(Math.max(S.full.t0, Math.min(d.v0.t0 + dt, d.v0.t1 - minSpan)), d.v0.t1);
  else setView(d.v0.t0, Math.min(S.full.t1, Math.max(d.v0.t1 + dt, d.v0.t0 + minSpan)));
});
NAV.cv.addEventListener('pointerup', () => { NAV.drag = null; });
NAV.cv.addEventListener('dblclick', () => home());
NAV.cv.addEventListener('wheel', (e) => {
  if (!S.full || !S.view) return;
  e.preventDefault();
  pushHist(false);
  const { t0, t1 } = S.view, f = Math.pow(1.0015, e.deltaY * (e.deltaMode === 1 ? 33 : 1));
  const tm = Math.max(t0, Math.min(t1, navTOf(e.offsetX)));
  setView(tm - (tm - t0) * f, tm + (t1 - tm) * f);
}, { passive: false });

new ResizeObserver(navResize).observe($('navWrap'));
S.listeners.push(navSchedule);
