// SPDX-License-Identifier: MIT
/* SeriesTrace – curves kept in the work file (large data sets).
 *
 * For such a curve (c.lazy = true) the window never holds all values. Instead:
 *   c.t / c.v  hold the current *window*: the visible time range plus one view width of margin on both sides,
 *              either as raw values or – when zoomed out far – as min/max envelopes from the detail levels
 *              (4 points per bin: first, min, max, last). Drawing, ruler and Y scaling work on it unchanged.
 *   c.ov       holds an overview envelope of the whole time range (navigator, "full range" Y scaling).
 *   rangeCurve(c, a, b) fetches the *original* values of [a, b] for analysis, statistics, report and export
 *              and returns a stand-in curve object with filters and events applied to those values.
 *
 * Curves held in memory are not affected: rangeCurve() simply returns the curve itself.
 */
'use strict';

const Lazy = (() => {
  const OVERVIEW_PX = 2400;
  let timer = 0, gen = 0;
  const cache = new Map();                         // range stand-ins, newest last (small LRU)
  const CACHE_MAX = 6;

  /** Decode the binary answer of /api/window and /api/raw */
  function decode(buf) {
    const dv0 = new DataView(buf), n = dv0.getUint32(0, true);
    return { n, kind: dv0.getUint32(4, true), w: dv0.getFloat64(8, true),
      t: new Float64Array(buf, 16, n), v: new Float64Array(buf, 16 + 8 * n, n) };
  }

  async function request(path, c, t0, t1, extra = '') {
    const r = await fetch(`${path}?id=${c.id}&t0=${t0}&t1=${t1}${extra}`, { headers: authHeaders() });
    // range too large to load: the server answers with JSON instead of values (no error status, it is expected)
    if (r.status === 413 || (r.ok && (r.headers.get('content-type') || '').includes('json'))) {
      const j = await r.json();
      const err = new Error(T('lazy.tooMany', { count: fmtMillions(j.count), limit: fmtMillions(j.limit) }));
      err.tooMany = true; err.count = j.count; err.limit = j.limit;
      throw err;
    }
    if (!r.ok) throw new Error(T('lazy.failed'));
    return decode(await r.arrayBuffer());
  }
  const fmtMillions = (x) => (x / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 });

  function install(c, w, t0, t1, px) {
    c.t = w.t; c.v = w.v;
    c.win = { t0, t1, kind: w.kind, w: w.w, res: (t1 - t0) / px };
    c.vf = null; c._fx = null; c.hlRes = null;
  }

  /** After loading: overview + first window for every work-file curve */
  async function init(curves) {
    await Promise.all(curves.filter((c) => c.lazy && c.n).map(async (c) => {
      const w = await request('/api/window', c, c.tmin, c.tmax, `&px=${OVERVIEW_PX}`);
      c.ov = { t: w.t, v: w.v };
      install(c, w, c.tmin, c.tmax, OVERVIEW_PX);
    }));
  }

  /** Does the current window still serve the visible range at sufficient resolution? */
  function fits(c, t0, t1, res) {
    const w = c.win;
    if (!w || w.t0 > t0 || w.t1 < t1) return false;
    return w.kind === 0 || w.res <= res * 1.5;
  }

  /** Fetch new windows for the visible work-file curves (called on every view change, debounced) */
  function schedule() {
    if (!S.curves.some((c) => c.lazy)) return;
    clearTimeout(timer);
    timer = setTimeout(refresh, 80);
  }
  async function refresh() {
    if (!S.view || !S.plot) return;
    const span = S.view.t1 - S.view.t0, res = span / Math.max(100, S.plot.w);
    const t0 = S.view.t0 - span, t1 = S.view.t1 + span, px = Math.max(300, S.plot.w * 3);
    const todo = S.curves.filter((c) => c.lazy && c.visible && c.n && !fits(c, S.view.t0, S.view.t1, res));
    if (!todo.length) return;
    const my = ++gen;
    const got = await Promise.all(todo.map((c) => request('/api/window', c, t0, t1, `&px=${px | 0}`).catch(() => null)));
    if (my !== gen) return;                        // a newer view change is already on its way
    todo.forEach((c, i) => { if (got[i]) install(c, got[i], t0, t1, px); });
    // filters and events only make sense on raw values (zoomed in); envelopes are shown unfiltered
    await Promise.all(todo.filter((c) => c.win && c.win.kind === 0).map((c) => filterCurve(c)));
    await Promise.all(todo.map((c) => eventsCurve(c)));
    scheduleBase();
  }

  /** Margin needed so that filters are correct at the edges of a range */
  function filterMargin(c) {
    const f = c.cfg && c.cfg.filter;
    if (!f) return 0;
    return Math.max(f.outlier && f.outlier.on ? f.outlier.win || 0 : 0,
      f.smooth && f.smooth.type !== 'none' ? f.smooth.win || 0 : 0);
  }

  /**
   * Original values of [a, b] as a stand-in curve (memory curves: the curve itself).
   * Throws an error with .tooMany = true if the range is larger than the server's limit.
   */
  async function rangeCurve(c, a, b) {
    if (!c || !c.lazy) return c;
    const m = filterMargin(c), key = `${c.id}|${a}|${b}|${JSON.stringify(c.cfg && c.cfg.filter)}|${JSON.stringify(c.cfg && c.cfg.hl)}`;
    if (cache.has(key)) { const hit = cache.get(key); cache.delete(key); cache.set(key, hit); return hit; }
    const w = await request('/api/raw', c, a - m, b + m);
    const pc = Object.create(c);                   // inherits name, color, unit, cfg …
    pc.t = w.t; pc.v = w.v; pc.vf = null; pc.hlRes = null; pc.isRange = true;
    await filterCurve(pc);
    await eventsCurve(pc);
    cache.set(key, pc);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return pc;
  }
  function clear() { cache.clear(); picked.clear(); report.clear(); big.clear(); }

  /* Synchronous code (export table, report) works with S.curves. prepare() fetches the original values of the
     needed range beforehand; pick(c) then returns the stand-in for a work-file curve. */
  const picked = new Map();
  /* Curves whose range is too large to load (allowBig): their key figures are calculated block by block
     (Big.stats) and kept here; callers check isBig() and never use the window values for calculations. */
  const big = new Map();
  async function prepare(curves, a, b, allowBig = false) {
    picked.clear(); big.clear();
    for (const c of curves) {                      // one after another (memory)
      if (!c || !c.lazy) continue;
      try { picked.set(c.id, await rangeCurve(c, a, b)); } catch (err) {
        if (!(allowBig && err.tooMany)) throw err;
        big.set(c.id, null);
      }
    }
  }
  const pick = (c) => (c && picked.get(c.id)) || c;
  const isBig = (c) => !!c && big.has(c.id);
  const bigStats = (c) => (c && big.get(c.id)) || null;
  const setBig = (id, st) => big.set(id, st);
  /* prepare() + pick() share one set of fetched ranges, so callers that use them (export and its preview, report
     and its preview) run one after another: exclusive(fn) waits until the previous one is finished. */
  let lock = Promise.resolve();
  function exclusive(fn) {
    const run = lock.then(() => fn(), () => fn());
    lock = run.catch(() => {});
    return run;
  }

  /** Free the fetched ranges (between the parts of a large export) */
  function release() { cache.clear(); picked.clear(); }

  /* Report chart: its time range may differ from the screen, so it gets windows of its own */
  const report = new Map();
  async function prepareChart(curves, a, b, px) {
    report.clear();
    await Promise.all(curves.filter((c) => c && c.lazy && c.n).map(async (c) => {
      report.set(c.id, await request('/api/window', c, a, b, `&px=${px | 0}`));
    }));
  }
  /** Run fn with the report windows installed (curves are restored afterwards) */
  function withChartWindows(fn) {
    const saved = [];
    for (const c of S.curves) {
      const w = report.get(c.id);
      if (!w) continue;
      saved.push([c, c.t, c.v, c.vf, c.win]);
      c.t = w.t; c.v = w.v; c.vf = null; c.win = { kind: w.kind, w: w.w };
    }
    try { return fn(); } finally {
      for (const [c, t, v, vf, win] of saved) { c.t = t; c.v = v; c.vf = vf; c.win = win; }
    }
  }

  /** Value range of the whole curve (for "full range" Y scaling) */
  function fullRange(c) {
    if (!c.ov) return null;
    let lo = Infinity, hi = -Infinity;
    for (const y of c.ov.v) { if (y < lo) lo = y; if (y > hi) hi = y; }
    return [lo, hi];
  }

  /** Gap threshold: envelopes have one point group per bin, so short gaps cannot be shown when zoomed out */
  function gap(c, base) {
    return c.win && c.win.kind === 1 ? Math.max(base, c.win.w * 1.6) : base;
  }

  return { init, schedule, refresh, rangeCurve, clear, filterMargin, isBig, bigStats, setBig, release, exclusive, fullRange, gap, prepare, pick, prepareChart, withChartWindows,
    any: () => S.curves.some((c) => c.lazy), isEnvelope: (c) => !!(c.win && c.win.kind === 1) };
})();
