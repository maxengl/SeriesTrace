// SPDX-License-Identifier: MIT
/* SeriesTrace – Diagramm: Zeichnen, Zoom, Verschieben, Lineal (Mauszeiger) und Bereichslineale */
'use strict';

// Kurvenfarben: 8 gut unterscheidbare Grundfarben, danach dunklere Varianten
const PALETTE = [
  '#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647',
  '#0f4a96', '#a8481a', '#006b55', '#9a6a00', '#b03a6e', '#0b5a17', '#3f2a99', '#a12627',
  '#111111', '#808080',
];

const S = {
  settings: { colors: {}, hidden: [], export: {}, curveCfg: {} },
  curves: [], files: [],
  full: null, view: null,
  axisMode: 'individual', activeId: null,
  opt: { gaps: true, step: false, points: false, raw: true, bands: true },
  tool: 'zoom', zoomAxis: 'x',
  yMode: 'auto',           // Y-Skalierung: auto (sichtbarer Ausschnitt) | full (Gesamtbereich) | fixed (eingegebene Werte)
  yFix: null,              // manueller Y-Zoom: null = aus, sonst { common?:{min,max}, [id]:{min,max} }
  hist: [], lastHistPush: 0,
  hoverX: null, hoverY: null, pinT: null,
  ana: { on: false, a: 0, b: 0 },
  drag: null, size: { w: 0, h: 0, dpr: 1 },
  plot: { x: 72, y: 26, w: 0, h: 0 },
  stats: new Map(), rowRefs: new Map(),
  listeners: [],           // Callbacks nach Ansichtsänderung
};

/** Anzeigewerte (gefiltert, falls Filter aktiv) */
const dv = (c) => c.vf || c.v;

const cBase = $('cBase'), cOver = $('cOver');
const bctx = cBase.getContext('2d'), octx = cOver.getContext('2d');

function resize() {
  const r = $('chartWrap').getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  S.size = { w: r.width, h: r.height, dpr };
  for (const c of [cBase, cOver]) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
  S.plot = { x: 72, y: 26, w: Math.max(10, r.width - 72 - 18), h: Math.max(10, r.height - 26 - 40) };
  scheduleBase();
}

let raf = 0, needBase = false, needOver = false;
function scheduleBase() { needBase = needOver = true; req(); }
function scheduleOver() { needOver = true; req(); }
function req() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    if (needBase) { needBase = false; drawBase(); }
    if (needOver) { needOver = false; drawOver(); updateRulerUI(); }
  });
}

const xOf = (t) => S.plot.x + (t - S.view.t0) * S.plot.w / (S.view.t1 - S.view.t0);
const tOfX = (x) => S.view.t0 + (x - S.plot.x) * (S.view.t1 - S.view.t0) / S.plot.w;
// Linealzeit auf volle Sekunden runden (außer bei sehr starkem Zoom)
const snapT = (t) => (S.view.t1 - S.view.t0 > 2e4 ? Math.round(t / 1000) * 1000 : Math.round(t));
const gapOf = (c) => (S.opt.gaps && c.dt ? c.dt * 10 : Infinity);
const yPix = (r, val) => S.plot.y + (1 - (val - r.min) / (r.max - r.min)) * S.plot.h;
const valOfY = (r, py) => r.min + (1 - (py - S.plot.y) / S.plot.h) * (r.max - r.min);

function padRange(lo, hi) {
  if (!isFinite(lo) || !isFinite(hi)) return { min: 0, max: 1 };
  if (lo === hi) { const p = Math.abs(lo) * 0.05 || 1; return { min: lo - p, max: hi + p }; }
  const p = (hi - lo) * 0.06;
  return { min: lo - p, max: hi + p };
}

/** Min/Max der Werte im sichtbaren Zeitbereich */
function extent(t, v, t0, t1) {
  let a = lb(t, t0), b = ub(t, t1);
  if (b <= a) { a = Math.max(0, a - 1); b = Math.min(t.length, b + 1); }
  let lo = Infinity, hi = -Infinity;
  for (let i = a; i < b; i++) { const y = v[i]; if (y < lo) lo = y; if (y > hi) hi = y; }
  return [lo, hi];
}

const visCurves = () => S.curves.filter((c) => c.visible && c.n && c.t);
function axisCurve() {
  const vis = visCurves();
  return vis.find((c) => c.id === S.activeId) || vis[0] || null;
}

/** Min/Max über alle Daten einer Kurve (zwischengespeichert, solange sich die Werte nicht ändern) */
function fullExtent(c) {
  const withRaw = !!(c.vf && S.opt.raw), src = dv(c);
  if (c._fx && c._fx.src === src && c._fx.raw === withRaw) return c._fx.r;
  let [lo, hi] = extent(c.t, src, -Infinity, Infinity);
  if (withRaw) { const [a, b] = extent(c.t, c.v, -Infinity, Infinity); lo = Math.min(lo, a); hi = Math.max(hi, b); }
  c._fx = { src, raw: withRaw, r: [lo, hi] };
  return c._fx.r;
}
/** Feste Werte anwenden: leere Felder (null) bleiben beim automatisch bestimmten Wert */
function applyFixed(r, f) {
  if (!f) return r;
  const min = f.min != null ? f.min : r.min, max = f.max != null ? f.max : r.max;
  return min < max ? { min, max } : r;
}

/** Y-Bereiche aller sichtbaren Kurven bestimmen (gewählte Y-Skalierung, ggf. manueller Y-Zoom) */
function computeY() {
  const vis = visCurves(), { t0, t1 } = S.view, yr = S.settings.yRanges || {};
  for (const c of vis) {
    let lo, hi;
    if (S.yMode === 'full') [lo, hi] = fullExtent(c);
    else {
      [lo, hi] = extent(c.t, dv(c), t0, t1);
      if (c.vf && S.opt.raw) { const [a, b] = extent(c.t, c.v, t0, t1); lo = Math.min(lo, a); hi = Math.max(hi, b); }
    }
    c._auto = [lo, hi];
    c._y = padRange(lo, hi);
    if (S.yMode === 'fixed' && S.axisMode !== 'common') c._y = applyFixed(c._y, yr[c.name]);
  }
  if (S.axisMode === 'common') {
    let lo = Infinity, hi = -Infinity;
    for (const c of vis) { lo = Math.min(lo, c._auto[0]); hi = Math.max(hi, c._auto[1]); }
    let r = padRange(lo, hi);
    if (S.yMode === 'fixed') r = applyFixed(r, yr.__common);
    if (S.yFix && S.yFix.common) r = S.yFix.common;
    S._commonY = r;
    for (const c of vis) c._y = r;
  } else if (S.yFix) {
    for (const c of vis) if (S.yFix[c.id]) c._y = S.yFix[c.id];
  }
}

/**
 * Zeitreihe zeichnen (mit Min/Max-Reduktion pro Pixelspalte).
 * tA/tB begrenzen optional den Zeitbereich (z. B. für Ereignisse).
 */
function drawSeries(ctx, t, v, r, gap, tA = -Infinity, tB = Infinity, step = false) {
  const n = t.length, P = S.plot, V = S.view;
  let i0 = lb(t, Math.max(tA, V.t0)), i1 = ub(t, Math.min(tB, V.t1));
  if (tA <= V.t0) i0 = Math.max(0, i0 - 1);
  if (tB >= V.t1) i1 = Math.min(n, i1 + 1);
  if (i1 - i0 < 1) return 0;
  const k = P.w / (V.t1 - V.t0), cols = Math.ceil(P.w) + 1;
  const yOf = (val) => P.y + (1 - (val - r.min) / (r.max - r.min)) * P.h;
  ctx.beginPath();
  if (i1 - i0 <= P.w * 3) {
    let pen = false, pt = 0, py = 0;
    for (let i = i0; i < i1; i++) {
      const val = v[i];
      if (val !== val) { pen = false; continue; }
      const x = P.x + (t[i] - V.t0) * k, y = yOf(val);
      if (!pen || t[i] - pt > gap) ctx.moveTo(x, y);
      else { if (step) ctx.lineTo(x, py); ctx.lineTo(x, y); }
      pen = true; pt = t[i]; py = y;
    }
  } else {
    let col = -1, mn = 0, mx = 0, fv = 0, lv = 0, ft = 0, lt = 0, pen = false, plt = 0;
    const flush = () => {
      const x = P.x + col + 0.5;
      if (!pen || ft - plt > gap) ctx.moveTo(x, yOf(fv)); else ctx.lineTo(x, yOf(fv));
      ctx.lineTo(x, yOf(mn)); ctx.lineTo(x, yOf(mx)); ctx.lineTo(x, yOf(lv));
      pen = true; plt = lt;
    };
    for (let i = i0; i < i1; i++) {
      const val = v[i];
      if (val !== val) { if (col >= 0) flush(); col = -1; pen = false; continue; }
      let cc = Math.floor((t[i] - V.t0) * k);
      if (cc < 0) cc = 0; else if (cc >= cols) cc = cols - 1;
      if (cc !== col) {
        if (col >= 0) flush();
        col = cc; mn = mx = fv = val; ft = t[i];
      } else { if (val < mn) mn = val; if (val > mx) mx = val; }
      lv = val; lt = t[i];
    }
    if (col >= 0) flush();
  }
  ctx.stroke();
  return i1 - i0;
}

function drawBase() {
  const { w, h, dpr } = S.size, P = S.plot, ctx = bctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  if (typeof navSchedule === 'function') navSchedule();       // Übersichtsleiste mitführen
  if (!S.view || !S.curves.length) return;

  const vis = visCurves();
  computeY();
  const ac = axisCurve();
  ctx.font = '11px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'middle';

  // Y-Achse + horizontales Raster
  if (ac) {
    const { min, max } = ac._y;
    const stepV = niceStep(max - min, P.h / 42);
    ctx.strokeStyle = '#ececec'; ctx.lineWidth = 1; ctx.fillStyle = '#555'; ctx.textAlign = 'right';
    for (let v = Math.ceil(min / stepV) * stepV; v <= max + stepV * 1e-9; v += stepV) {
      const y = Math.round(yPix(ac._y, v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(P.x, y); ctx.lineTo(P.x + P.w, y); ctx.stroke();
      ctx.fillText(fmtTick(Math.abs(v) < stepV * 1e-9 ? 0 : v), P.x - 8, y);
    }
    ctx.fillStyle = ac.color; ctx.fillRect(P.x - 3, P.y, 3, P.h);
    ctx.textAlign = 'left'; ctx.fillStyle = '#111';
    ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
    let label = S.axisMode === 'common' ? 'Gemeinsame Y-Achse' : `Y-Achse: ${ac.name}${ac.unit ? ' [' + ac.unit + ']' : ''}`;
    if (S.yFix) label += '   (Y gezoomt – Doppelklick oder „Y-Zoom zurücksetzen“ setzt zurück)';
    else if (S.yMode === 'full') label += '   · Y: Gesamtbereich';
    else if (S.yMode === 'fixed') label += '   · Y: feste Werte';
    ctx.fillText(label, P.x, 12);
    ctx.font = '11px "Segoe UI", system-ui, sans-serif';
  }
  // angezeigter Zeitraum oben rechts – bleibt auch im Vollbild und im exportierten Bild sichtbar
  ctx.textAlign = 'right'; ctx.fillStyle = '#666'; ctx.textBaseline = 'middle';
  const noMs = (t) => fmtDT(t).replace(/,\d+$/, '');
  ctx.fillText(`${noMs(S.view.t0)} – ${noMs(S.view.t1)}`, P.x + P.w, 12);

  // Zeitachse
  const ticks = timeTicks(S.view.t0, S.view.t1, P.w);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  let prevDate = null;
  for (const tk of ticks.list) {
    const x = Math.round(xOf(tk)) + 0.5;
    if (x < P.x - 1 || x > P.x + P.w + 1) continue;
    ctx.strokeStyle = '#f1f1f1'; ctx.beginPath(); ctx.moveTo(x, P.y); ctx.lineTo(x, P.y + P.h); ctx.stroke();
    ctx.strokeStyle = '#999'; ctx.beginPath(); ctx.moveTo(x, P.y + P.h); ctx.lineTo(x, P.y + P.h + 4); ctx.stroke();
    const [l1, l2] = ticks.label(tk);
    ctx.fillStyle = '#444'; ctx.fillText(l1, x, P.y + P.h + 7);
    if (l2 && l2 !== prevDate) { ctx.fillStyle = '#888'; ctx.fillText(l2, x, P.y + P.h + 21); prevDate = l2; }
  }
  ctx.strokeStyle = '#c8c8c8'; ctx.lineWidth = 1;
  ctx.strokeRect(P.x + 0.5, P.y + 0.5, P.w - 1, P.h - 1);

  ctx.save();
  ctx.beginPath(); ctx.rect(P.x, P.y, P.w, P.h); ctx.clip();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const order = [...vis.filter((c) => c !== ac), ...(ac ? [ac] : [])];   // aktive Kurve oben

  // 1) Ereignis-Bänder hinter allen Kurven
  for (const c of order) {
    const hl = c.hlRes;
    if (!hl || !hl.events.length) continue;
    ctx.fillStyle = rgba(c.cfg.hl.color || '#d40000', 0.10);
    const evs = hl.events, a = lbEv(evs, S.view.t0);
    let lastX = -1;
    for (let i = a; i < evs.length && evs[i].t0 <= S.view.t1; i++) {
      const x0 = Math.max(P.x, xOf(evs[i].t0)), x1 = Math.min(P.x + P.w, xOf(evs[i].t1 + (c.dt || 0)));
      const wpx = Math.max(1, x1 - x0);
      if (x0 + wpx <= lastX) continue;
      ctx.fillRect(x0, P.y, wpx, P.h);
      lastX = x0 + wpx;
    }
  }
  // 2) Grenzen / Toleranzbänder
  if (S.opt.bands) {
    for (const c of order) {
      const b = c.hlRes && c.hlRes.band;
      if (!b) continue;
      ctx.strokeStyle = rgba(c.cfg.hl.color || '#d40000', 0.75); ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      if (b.kind === 'const') {
        for (const val of [b.hi, b.lo]) {
          if (val == null) continue;
          const y = Math.round(yPix(c._y, val)) + 0.5;
          ctx.beginPath(); ctx.moveTo(P.x, y); ctx.lineTo(P.x + P.w, y); ctx.stroke();
        }
      } else {
        if (b.hi) drawSeries(ctx, c.t, b.hi, c._y, gapOf(c));
        if (b.lo) drawSeries(ctx, c.t, b.lo, c._y, gapOf(c));
        if (b.ref) { ctx.strokeStyle = rgba(c.color, 0.5); ctx.setLineDash([2, 3]); drawSeries(ctx, c.t, b.ref, c._y, gapOf(c)); }
      }
      ctx.setLineDash([]);
    }
  }
  // 3) Kurven
  for (const c of order) {
    const active = c === ac && vis.length > 1, gap = gapOf(c);
    if (c.vf && S.opt.raw) {
      ctx.strokeStyle = rgba(c.color, 0.22); ctx.lineWidth = 1;
      drawSeries(ctx, c.t, c.v, c._y, gap, -Infinity, Infinity, S.opt.step);
    }
    ctx.strokeStyle = c.color; ctx.lineWidth = active ? 2.2 : 1.6;
    const cnt = drawSeries(ctx, c.t, dv(c), c._y, gap, -Infinity, Infinity, S.opt.step);
    // Ereignis-Abschnitte in der Farbe der Ereignisregel
    const hl = c.hlRes;
    if (hl && hl.events.length) {
      ctx.strokeStyle = c.cfg.hl.color || '#d40000'; ctx.lineWidth = active ? 2.8 : 2.2;
      const evs = hl.events, a = lbEv(evs, S.view.t0);
      let drawn = 0;
      for (let i = a; i < evs.length && evs[i].t0 <= S.view.t1 && drawn < 1500; i++, drawn++) {
        drawSeries(ctx, c.t, dv(c), c._y, gap, evs[i].t0, evs[i].t1, S.opt.step);
      }
    }
    // Messpunkte
    if (S.opt.points || (cnt && cnt < P.w / 10)) {
      const t = c.t, v = dv(c), i0 = lb(t, S.view.t0), i1 = Math.min(ub(t, S.view.t1), i0 + 4000);
      if (i1 - i0 <= P.w) {
        ctx.fillStyle = c.color;
        for (let i = i0; i < i1; i++) { ctx.beginPath(); ctx.arc(xOf(t[i]), yPix(c._y, v[i]), active ? 3.2 : 2.6, 0, Math.PI * 2); ctx.fill(); }
      }
    }
  }
  ctx.restore();
}

/** erstes Ereignis, dessen Ende >= t */
function lbEv(evs, t) { let lo = 0, hi = evs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (evs[m].t1 < t) lo = m + 1; else hi = m; } return lo; }

const TSTEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 15e3, 3e4, 6e4, 12e4, 3e5, 6e5, 9e5, 18e5,
  36e5, 72e5, 108e5, 216e5, 432e5, D, 2 * D, 7 * D];
function timeTicks(t0, t1, pw) {
  const raw = (t1 - t0) / Math.max(2, pw / 115);
  const list = [];
  const step = TSTEPS.find((s) => s >= raw);
  if (step) {
    let s;
    if (step === 7 * D) {
      let day = Math.ceil(t0 / D);
      while ((((day + 4) % 7) + 7) % 7 !== 1) day++;
      s = day * D;
    } else s = Math.ceil(t0 / step) * step;
    for (; s <= t1 && list.length < 500; s += step) list.push(s);
    const label = (tk) => {
      if (step < 1000) return [fmtClock(tk, true), fmtDate(tk)];
      if (step < 6e4) return [fmtClock(tk), fmtDate(tk)];
      if (step < D) return [fmtClock(tk).slice(0, 5), fmtDate(tk)];
      const d = new Date(tk);
      return [`${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.`, String(d.getUTCFullYear())];
    };
    return { list, label };
  }
  const months = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600].find((m) => m * 30.44 * D >= raw) || 1200;
  const d0 = new Date(t0);
  let y = d0.getUTCFullYear(), m = d0.getUTCMonth();
  m = Math.ceil(m / Math.min(months, 12)) * Math.min(months, 12);
  if (months >= 12) { m = 0; y = Math.ceil(y / (months / 12)) * (months / 12); }
  for (let s = Date.UTC(y, m, 1); s <= t1 && list.length < 500; m += months, s = Date.UTC(y, m, 1)) if (s >= t0) list.push(s);
  const label = (tk) => {
    const d = new Date(tk);
    return months >= 12 ? [String(d.getUTCFullYear()), ''] : [MONTHS[d.getUTCMonth()], String(d.getUTCFullYear())];
  };
  return { list, label };
}

/* ------------------------------------------------------------------ Overlay */
/** Lineal folgt der Maus; ohne Maus über dem Diagramm wird eine gesetzte Markierung (z. B. aus der Ereignisliste) gezeigt */
function rulerT() {
  if (S.hoverX != null && S.view && S.hoverX >= S.plot.x && S.hoverX <= S.plot.x + S.plot.w && !S.drag) return snapT(tOfX(S.hoverX));
  if (S.pinT != null) return S.pinT;
  return null;
}
const isMark = () => S.pinT != null && !(S.hoverX != null && S.hoverX >= S.plot.x && S.hoverX <= S.plot.x + S.plot.w && !S.drag);

function valueAt(c, t, vals = dv(c)) {
  if (!c.t || !c.n) return null;
  const i = lb(c.t, t);
  let j = i;
  if (i >= c.n || (i > 0 && t - c.t[i - 1] < c.t[i] - t)) j = i - 1;
  if (j < 0) return null;
  const thr = c.dt ? c.dt * 10 : Infinity;
  if (Math.abs(c.t[j] - t) > thr && (t < c.tmin || t > c.tmax || S.opt.gaps)) return null;
  return { t: c.t[j], v: vals[j], raw: c.v[j], i: j };
}

function drawOver() {
  const { w, h, dpr } = S.size, P = S.plot, ctx = octx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!S.view) return;
  ctx.font = '11px "Segoe UI", system-ui, sans-serif';

  if (S.ana.on) {
    const xa = clamp(xOf(S.ana.a), P.x, P.x + P.w), xb = clamp(xOf(S.ana.b), P.x, P.x + P.w);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillRect(P.x, P.y, xa - P.x, P.h);
    ctx.fillRect(xb, P.y, P.x + P.w - xb, P.h);
    for (const [name, t] of [['A', S.ana.a], ['B', S.ana.b]]) {
      const x = xOf(t);
      if (x < P.x - 1 || x > P.x + P.w + 1) continue;
      const xr = Math.round(x) + 0.5;
      ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(xr, P.y); ctx.lineTo(xr, P.y + P.h); ctx.stroke();
      ctx.fillStyle = '#111'; roundRect(ctx, xr - 9, P.y - 1, 18, 17, 3); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(name, xr, P.y + 7.5);
      ctx.font = '11px "Segoe UI", system-ui, sans-serif';
      timeBadge(ctx, xr, t, '#111');
    }
  }

  const t = rulerT();
  if (t != null && xOf(t) >= P.x - 0.5 && xOf(t) <= P.x + P.w + 0.5) {
    const x = Math.round(xOf(t)) + 0.5;
    ctx.strokeStyle = isMark() ? '#111' : '#444'; ctx.lineWidth = 1;
    ctx.setLineDash(isMark() ? [] : [4, 3]);
    ctx.beginPath(); ctx.moveTo(x, P.y); ctx.lineTo(x, P.y + P.h); ctx.stroke();
    ctx.setLineDash([]);
    for (const c of S.curves) {
      if (!c.visible || !c._y) continue;
      const val = valueAt(c, t);
      if (!val) continue;
      const y = yPix(c._y, val.v);
      if (y < P.y - 2 || y > P.y + P.h + 2) continue;
      ctx.beginPath(); ctx.arc(xOf(val.t), y, 4, 0, Math.PI * 2);
      ctx.fillStyle = c.color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    }
    timeBadge(ctx, x, t, isMark() ? '#111' : '#444');
  }

  // Zoom-Rahmen
  const dr = S.drag;
  if (dr && dr.mode === 'box') {
    const ax = S.zoomAxis;
    let x0 = Math.min(dr.x0, dr.x1), x1 = Math.max(dr.x0, dr.x1), y0 = Math.min(dr.y0, dr.y1), y1 = Math.max(dr.y0, dr.y1);
    if (ax === 'x') { y0 = P.y; y1 = P.y + P.h; }
    if (ax === 'y') { x0 = P.x; x1 = P.x + P.w; }
    ctx.fillStyle = 'rgba(17,17,17,0.07)'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0); ctx.setLineDash([]);
  }
}

function timeBadge(ctx, x, t, bg) {
  const P = S.plot, txt = fmtDT(t, (S.view.t1 - S.view.t0) < 2e4);
  const tw = ctx.measureText(txt).width + 12;
  const bx = clamp(x - tw / 2, 2, S.size.w - tw - 2), by = P.y + P.h + 3;
  ctx.fillStyle = bg; roundRect(ctx, bx, by, tw, 17, 3); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(txt, bx + 6, by + 8.5);
}

/** Herkunftsdatei eines Zeitpunkts (aus den Zeitbereichen je Datei, kein Speicher pro Wert nötig) */
function sourceFile(c, t) {
  const seg = c.segments;
  if (!seg || !seg.length) return c.calc ? 'berechnet' : '';
  let lo = 0, hi = seg.length;                       // letzter Bereich mit Beginn <= t
  while (lo < hi) { const m = (lo + hi) >> 1; if (seg[m][0] <= t) lo = m + 1; else hi = m; }
  for (let i = lo - 1; i >= 0; i--) if (seg[i][1] >= t) return c.files[seg[i][2]];   // bei Überlappung gilt die spätere Datei
  return '';
}

/* Tooltip + Legendenwerte */
function updateRulerUI() {
  const t = rulerT(), tip = $('tooltip');
  $('rulerTime').textContent = t != null ? `${isMark() ? 'Markierung' : 'Lineal'}: ${fmtDT(t)}` : '';
  for (const c of S.curves) {
    const ref = S.rowRefs.get(c.id);
    if (!ref) continue;
    const val = t != null && c.visible ? valueAt(c, t) : null;
    ref.val.textContent = val ? fmtNum(val.v) : '–';
    ref.val.dataset.tip = val ? `Wert am Lineal|${fmtDT(val.t)} · Datei: ${sourceFile(c, val.t) || '–'}` : '';
  }
  if (t == null) { tip.hidden = true; return; }
  const rows = [];
  let more = 0;
  const showSrc = S.files.filter((f) => !f.excluded).length > 1 || S.curves.some((c) => c.calc);
  for (const c of S.curves) {
    if (!c.visible) continue;
    const val = valueAt(c, t);
    if (!val) continue;
    if (rows.length >= 14) { more++; continue; }
    const raw = c.vf ? `<span class="muted"> (roh ${fmtNum(val.raw)})</span>` : '';
    const src = showSrc ? sourceFile(c, val.t) : '';
    rows.push(`<div class="tt-row"><span class="sw" style="background:${c.color}"></span><span class="nm">${esc(c.name)}${src ? `<span class="tt-src">${esc(src)}</span>` : ''}</span><span class="val">${fmtNum(val.v)}${c.unit ? ' ' + esc(c.unit) : ''}${raw}</span></div>`);
  }
  if (!rows.length) { tip.hidden = true; return; }
  tip.innerHTML = `<div class="tt-time">${fmtDT(t)}</div>${rows.join('')}${more ? `<div class="muted">+ ${more} weitere (siehe Legende)</div>` : ''}`;
  tip.hidden = false;
  const x = xOf(t), tw = tip.offsetWidth;
  let left = x + 14;
  if (left + tw > S.size.w - 4) left = x - tw - 14;
  tip.style.left = Math.max(4, left) + 'px';
  tip.style.top = (S.plot.y + 24) + 'px';
}

/* ------------------------------------------------------------------ Ansicht & Verlauf */
function cloneY(y) { return y ? JSON.parse(JSON.stringify(y)) : null; }
function pushHist(force) {
  const now = Date.now();
  if (!S.view) return;
  if (!force && now - S.lastHistPush < 700) { S.lastHistPush = now; return; }
  S.lastHistPush = now;
  const last = S.hist[S.hist.length - 1];
  if (last && last.view.t0 === S.view.t0 && last.view.t1 === S.view.t1 && JSON.stringify(last.yFix) === JSON.stringify(S.yFix)) return;
  S.hist.push({ view: { ...S.view }, yFix: cloneY(S.yFix) });
  if (S.hist.length > 60) S.hist.shift();
}
function undoView() {
  const h = S.hist.pop();
  if (!h) { setStatus('Keine vorherige Ansicht.'); return; }
  S.yFix = h.yFix;
  setView(h.view.t0, h.view.t1);
}

function setView(t0, t1) {
  if (!S.full) return;
  const minSpan = 200, fullSpan = S.full.t1 - S.full.t0, maxSpan = Math.max(fullSpan * 3, 6e4);
  const span = clamp(t1 - t0, minSpan, maxSpan);
  const mid = (t0 + t1) / 2;
  if (t1 - t0 !== span) { t0 = mid - span / 2; t1 = mid + span / 2; }
  if (t1 < S.full.t0 + span * 0.05) { t1 = S.full.t0 + span * 0.05; t0 = t1 - span; }
  if (t0 > S.full.t1 - span * 0.05) { t0 = S.full.t1 - span * 0.05; t1 = t0 + span; }
  S.view = { t0, t1 };
  updateRangeUI();
  scheduleBase();
  for (const f of S.listeners) f();
}
function home() { if (S.full) { pushHist(true); S.yFix = null; S.pinT = null; setView(S.full.t0, S.full.t1); } }

function updateRangeUI() {
  const ae = document.activeElement;
  if (S.view) {
    if (ae !== $('viewFrom')) $('viewFrom').value = toInput(S.view.t0);
    if (ae !== $('viewTo')) $('viewTo').value = toInput(S.view.t1);
  } else { $('viewFrom').value = ''; $('viewTo').value = ''; }
  $('dataRange').innerHTML = S.full ? `Daten gesamt (${fmtDur(S.full.t1 - S.full.t0)}):<br>${fmtDT(S.full.t0)} – ${fmtDT(S.full.t1)}` : 'Noch keine Daten geladen';
}

/** Y-Bereiche mit Funktion transformieren (für Y-Zoom/Y-Verschieben) */
function transformY(fn, base) {
  const src = base || S;
  const fix = {};
  if (S.axisMode === 'common') {
    const r = (src.yFix && src.yFix.common) || S._commonY;
    if (r) fix.common = fn(r);
  } else {
    for (const c of visCurves()) {
      const r = (src.yFix && src.yFix[c.id]) || c._y;
      if (r) fix[c.id] = fn(r);
    }
  }
  S.yFix = fix;
  scheduleBase();
}

/* ------------------------------------------------------------------ Maus */
function hitRuler(x) {
  if (!S.ana.on) return null;
  const da = Math.abs(x - xOf(S.ana.a)), db = Math.abs(x - xOf(S.ana.b));
  if (Math.min(da, db) > 6) return null;
  return da <= db ? 'A' : 'B';
}
const inPlot = (x, y) => x >= S.plot.x && x <= S.plot.x + S.plot.w && y >= S.plot.y - 4 && y <= S.plot.y + S.plot.h;

cOver.addEventListener('pointerdown', (e) => {
  if (!S.view || (e.button !== 0 && e.button !== 1)) return;
  e.preventDefault();
  cOver.setPointerCapture(e.pointerId);
  const x = e.offsetX, y = e.offsetY, hit = e.button === 0 ? hitRuler(x) : null;
  const pan = e.button === 1 || S.tool === 'pan' || (e.shiftKey && S.tool === 'zoom');
  if (hit) S.drag = { mode: hit };
  else if (pan) S.drag = { mode: 'pan', x0: x, y0: y, v0: { ...S.view }, y0fix: cloneY(S.yFix), moved: false };
  else S.drag = { mode: 'box', x0: x, y0: y, x1: x, y1: y, moved: false };
  updateCursor(x, y);
});
cOver.addEventListener('pointermove', (e) => {
  if (!S.view) return;
  const x = e.offsetX, y = e.offsetY;
  S.hoverX = x; S.hoverY = y;
  const dr = S.drag;
  if (dr) {
    if (dr.mode === 'pan') {
      if (!dr.moved && Math.hypot(x - dr.x0, y - dr.y0) > 3) { dr.moved = true; pushHist(true); }
      if (dr.moved) {
        const dt = (x - dr.x0) * (dr.v0.t1 - dr.v0.t0) / S.plot.w;
        if (dr.y0fix) {
          const dy = y - dr.y0;
          transformY((r) => { const s = dy / S.plot.h * (r.max - r.min); return { min: r.min + s, max: r.max + s }; }, { yFix: dr.y0fix });
        }
        setView(dr.v0.t0 - dt, dr.v0.t1 - dt);
      }
    } else if (dr.mode === 'box') {
      dr.x1 = clamp(x, S.plot.x, S.plot.x + S.plot.w);
      dr.y1 = clamp(y, S.plot.y, S.plot.y + S.plot.h);
      if (Math.hypot(dr.x1 - dr.x0, dr.y1 - dr.y0) > 3) dr.moved = true;
    } else {
      const t = snapT(tOfX(clamp(x, S.plot.x, S.plot.x + S.plot.w)));
      if (dr.mode === 'A') S.ana.a = t; else S.ana.b = t;
      updateAnaUI();
      scheduleStats();
    }
  }
  updateCursor(x, y);
  scheduleOver();
});
cOver.addEventListener('pointerup', (e) => {
  const dr = S.drag;
  S.drag = null;
  if (!dr) return;
  const P = S.plot;
  if ((dr.mode === 'pan' || dr.mode === 'box') && !dr.moved) {
    S.pinT = null;                                   // einfacher Klick: Markierung entfernen
  } else if (dr.mode === 'box') {
    const ax = S.zoomAxis;
    const xa = Math.min(dr.x0, dr.x1), xb = Math.max(dr.x0, dr.x1), ya = Math.min(dr.y0, dr.y1), yb = Math.max(dr.y0, dr.y1);
    const doX = ax !== 'y' && xb - xa > 4, doY = ax !== 'x' && yb - ya > 4;
    if (doX || doY) pushHist(true);
    if (doY) transformY((r) => ({ min: valOfY(r, yb), max: valOfY(r, ya) }));
    if (doX) setView(tOfX(xa), tOfX(xb)); else if (doY) scheduleBase();
  } else if (dr.mode === 'A' || dr.mode === 'B') {
    clampAna(); scheduleStats();
  }
  updateCursor(e.offsetX, e.offsetY);
  scheduleOver();
  void P;
});
cOver.addEventListener('pointerleave', () => { if (!S.drag) { S.hoverX = null; scheduleOver(); } });
cOver.addEventListener('dblclick', () => home());
cOver.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
cOver.addEventListener('wheel', (e) => {
  if (!S.view) return;
  e.preventDefault();
  const { t0, t1 } = S.view, span = t1 - t0;
  pushHist(false);
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    const d = (e.shiftKey ? e.deltaY : e.deltaX) * span / S.plot.w;
    setView(t0 + d, t1 + d);
    return;
  }
  const f = Math.pow(1.0015, e.deltaY * (e.deltaMode === 1 ? 33 : 1));
  const ax = e.ctrlKey ? 'y' : e.altKey ? 'x' : S.zoomAxis;
  if (ax !== 'x') {
    const py = clamp(e.offsetY, S.plot.y, S.plot.y + S.plot.h);
    transformY((r) => { const c = valOfY(r, py); return { min: c - (c - r.min) * f, max: c + (r.max - c) * f }; });
  }
  if (ax !== 'y') {
    const tm = tOfX(clamp(e.offsetX, S.plot.x, S.plot.x + S.plot.w));
    setView(tm - (tm - t0) * f, tm + (t1 - tm) * f);
  }
}, { passive: false });

function updateCursor(x, y) {
  let cur = 'crosshair';
  if (S.drag) cur = S.drag.mode === 'pan' ? 'grabbing' : S.drag.mode === 'box' ? 'crosshair' : 'ew-resize';
  else if (hitRuler(x)) cur = 'ew-resize';
  else if (S.tool === 'pan') cur = 'grab';
  else if (S.zoomAxis === 'x') cur = 'col-resize';
  else if (S.zoomAxis === 'y') cur = 'row-resize';
  cOver.style.cursor = cur;
  void y;
}

/* ------------------------------------------------------------------ Bild */
function composeImage() {
  const { w, h, dpr } = S.size;
  const vis = visCurves();
  const lineH = 20, cols = Math.max(1, Math.floor(w / 280)), rows = Math.ceil(vis.length / cols);
  const extraTop = 26, extraBottom = rows * lineH + 14;
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * dpr); cv.height = Math.round((h + extraTop + extraBottom) * dpr);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h + extraTop + extraBottom);
  ctx.fillStyle = '#111'; ctx.font = '600 13px "Segoe UI", system-ui, sans-serif'; ctx.textBaseline = 'middle';
  ctx.fillText(`${fmtDT(S.view.t0)} – ${fmtDT(S.view.t1)}  (${fmtDur(S.view.t1 - S.view.t0)})`, 12, 14);
  ctx.drawImage(cBase, 0, extraTop, w, h);
  ctx.drawImage(cOver, 0, extraTop, w, h);
  ctx.font = '12px "Segoe UI", system-ui, sans-serif';
  vis.forEach((c, i) => {
    const x = 12 + (i % cols) * 280, y = h + extraTop + 8 + Math.floor(i / cols) * lineH + lineH / 2;
    ctx.fillStyle = c.color; ctx.fillRect(x, y - 2, 16, 4);
    ctx.fillStyle = '#111';
    let txt = c.name + (c.unit ? ` [${c.unit}]` : '');
    while (ctx.measureText(txt).width > 250 && txt.length > 4) txt = txt.slice(0, -2);
    ctx.fillText(txt, x + 22, y);
  });
  return cv;
}
