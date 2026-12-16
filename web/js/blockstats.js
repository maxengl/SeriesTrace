// SPDX-License-Identifier: MIT
/* SeriesTrace – block-wise calculation of very large ranges (multi-core stage 3).
 *
 * Work-file curves can hold far more values than a browser window should keep at once. If a range is larger
 * than the server's raw limit (see store.raw_limit), its key figures are calculated block by block:
 *   - the range is split into blocks of a few million values (/api/count tells the index range),
 *   - every block is fetched from the work file (/api/block, with filter margin and one neighbour each side),
 *     filtered if a filter is set, and handed to a calculation thread (Filters.blockPass),
 *   - several blocks run at the same time (one per calculation thread), so only a few blocks are in memory,
 *   - the partial results are merged exactly:
 *       count, min/max (+ time), mean and standard deviation (Welford/Chan), time-weighted mean (trapezoid area),
 *       first/last value, histogram and duration curve (fixed classes, added up),
 *       median and percentiles: exact order statistics by narrowing value classes over a few passes.
 * The results are identical to the calculation over the whole range (apart from rounding in the last digit).
 */
'use strict';

const Big = (() => {
  let Q = 4096;                      // value classes per narrowing pass (quantiles)
  let COLLECT = 1_000_000;           // a class with at most this many values is collected and sorted directly

  /* ---------------------------------------------------------------- server access */
  async function count(c, a, b) {
    const r = await fetch(`/api/count?id=${c.id}&t0=${a}&t1=${b}`, { headers: authHeaders() });
    if (!r.ok) throw new Error(T('lazy.failed'));
    return r.json();                                  // { i0, i1, limit, block }
  }
  async function fetchBlock(c, i0, i1, margin) {
    const r = await fetch(`/api/block?id=${c.id}&i0=${i0}&i1=${i1}&m=${margin}`, { headers: authHeaders() });
    if (!r.ok) throw new Error(T('lazy.failed'));
    const buf = await r.arrayBuffer(), h = new Uint32Array(buf, 0, 4), n = h[0];
    // own buffers for t and v, so both can be handed over to the calculation thread
    return { t: new Float64Array(buf.slice(16, 16 + 8 * n)), v: new Float64Array(buf.slice(16 + 8 * n, 16 + 16 * n)), o0: h[1], o1: h[2] };
  }

  /** Has the curve a filter that changes the values? Then every block is filtered with its margin first. */
  function filterCfg(c) {
    const f = c.cfg && c.cfg.filter;
    return f && ((f.outlier && f.outlier.on) || (f.smooth && f.smooth.type !== 'none')) ? f : null;
  }

  /**
   * One pass over all blocks: opt(k) gives the pass options of block k, done(k, result) takes the result.
   * As many blocks run at once as there are calculation threads; stale() aborts between blocks.
   */
  async function pass(c, job, opt, done, stale, extra = null) {
    const { i0, i1, block } = job, nb = Math.max(1, Math.ceil((i1 - i0) / block));
    const m = Math.max(Lazy.filterMargin(c), (extra && extra.margin) || 0), cfg = filterCfg(c);
    let next = 0;
    async function lane() {
      while (next < nb) {
        const k = next++;
        if (stale && stale()) throw Object.assign(new Error('stale'), { cancelled: true });
        const a = i0 + k * block, b = Math.min(i1, a + block);
        const blk = await fetchBlock(c, a, b, m);
        const o = Object.assign({ o0: blk.o0, o1: blk.o1, pairFirst: k > 0 }, opt(k));
        const ref = extra && extra.refFor ? await extra.refFor(blk) : null;   // reference curve of the block (events)
        done(k, await Compute.run(null, 'block', { t: blk.t, v: blk.v, dt: c.dt, cfg, opt: o, ref }, [blk.t, blk.v]),
          a - blk.o0);                                // offset: local index + offset = index in the curve
        job.progress && job.progress(++job.doneBlocks, job.totalBlocks);
      }
    }
    await Promise.all(Array.from({ length: Math.min(nb, Math.max(1, Compute.size)) }, lane));
  }

  /* ---------------------------------------------------------------- merging */
  function mergeFirst(parts) {
    let n = 0, mean = 0, M2 = 0, area = 0, mn = Infinity, mx = -Infinity, mnT = 0, mxT = 0;
    for (const p of parts) {                         // blocks in time order
      if (!p || !p.n) continue;
      const d = p.mean - mean, N = n + p.n;
      M2 += p.M2 + d * d * n * p.n / N; mean += d * p.n / N; n = N;
      area += p.area;
      if (p.mn < mn) { mn = p.mn; mnT = p.mnT; }
      if (p.mx > mx) { mx = p.mx; mxT = p.mxT; }
    }
    if (!n) return null;
    const first = parts.find((p) => p && p.n), last = [...parts].reverse().find((p) => p && p.n);
    const span = last.t1 - first.t0;
    return { n, mn, mx, mnT, mxT, range: mx - mn, mean, std: n > 1 ? Math.sqrt(M2 / (n - 1)) : 0,
      tw: n > 1 && span > 0 ? area / span : mean, area, covered: n > 1 ? span : 0,
      first: first.first, last: last.last, delta: last.last - first.first };
  }
  const addInto = (acc, arr) => { for (let i = 0; i < arr.length; i++) acc[i] += arr[i]; };

  /** Ranks (0-based, sorted order) needed for the median and the given percentiles (same rule as pctl()) */
  function ranksFor(n, ps) {
    const r = new Set(n % 2 ? [(n - 1) / 2] : [n / 2 - 1, n / 2]);
    for (const p of ps) { const i = Math.floor((n - 1) * p); r.add(i); if (i + 1 < n) r.add(i + 1); }
    return [...r];
  }

  /* ---------------------------------------------------------------- main entry */
  /**
   * Key figures of [a, b] of a work-file curve, calculated block by block.
   * want: { pct: [0.05, …] percentiles, hist: true (classes as in the "Verteilung" tab), dur: true (duration curve) }
   * Result: the fields of Filters.stats() plus median, pct (Map p -> value), hist, dur, integ (trapezoid area),
   * covered, big: true.
   */
  async function stats(c, a, b, want = {}, stale = null, progress = null) {
    const info = await count(c, a, b);
    const job = { i0: info.i0, i1: info.i1, block: info.block, progress, doneBlocks: 0 };
    const nb = Math.max(1, Math.ceil((info.i1 - info.i0) / info.block));
    if (info.i1 <= info.i0) return null;
    // passes: 1 (basics) + 1 (classes) + about 1 (collect) – used for the progress display
    job.totalBlocks = nb * 3;

    // pass 1: basics
    const p1 = new Array(nb);
    await pass(c, job, () => ({ pass: 1 }), (k, r) => { p1[k] = r; }, stale);
    const st = mergeFirst(p1);
    if (!st) return null;
    st.big = true; st.integ = st.area; st.blocks = nb;

    // pass 2 … : classes for quantiles, histogram and duration curve
    const n = st.n, ranks = ranksFor(n, want.pct || []);
    let pending = ranks.map((r) => ({ r, lo: st.mn, hi: st.mx, closed: true, base: 0 }));
    const value = new Map();
    let first = true;
    while (pending.length) {
      const ranges = [];                              // unique ranges of this pass
      const key = (p) => `${p.lo}|${p.hi}|${p.closed}`;
      const idx = new Map();
      for (const p of pending) if (!idx.has(key(p))) { idx.set(key(p), ranges.length); ranges.push({ lo: p.lo, hi: p.hi, closed: p.closed }); }
      const acc = ranges.map(() => ({ q: new Float64Array(Q), mn: Infinity, mx: -Infinity }));
      const extra = {};
      if (first) {
        if (want.hist) {
          const h = histBins(n, st.mn, st.mx);
          extra.hnb = h.nb; extra.hb0 = h.b0; extra.hstep = h.step;
          st.hist = { ...h, counts: new Float64Array(h.nb) };
        }
        if (want.dur && isFinite(st.mn) && isFinite(st.mx)) {
          Object.assign(extra, { dnb: st.mx > st.mn ? 4096 : 1, dmin: st.mn, dmax: st.mx, B: b,
            gap: c.dt ? c.dt * 10 : Infinity, hold: c.dt || 1 });
          st.dur = { w: new Float64Array(extra.dnb), bmin: new Float64Array(extra.dnb).fill(Infinity),
            bmax: new Float64Array(extra.dnb).fill(-Infinity), tot: 0, vmin: st.mn, vmax: st.mx };
        }
      }
      await pass(c, job, () => ({ pass: 2, Q, ranges, ...extra }), (k, r) => {
        r.ranges.forEach((x, i) => { addInto(acc[i].q, x.q); if (x.mn < acc[i].mn) acc[i].mn = x.mn; if (x.mx > acc[i].mx) acc[i].mx = x.mx; });
        if (r.h) addInto(st.hist.counts, r.h);
        if (r.d) {
          const D = st.dur; addInto(D.w, r.d.w); D.tot += r.d.tot;
          for (let i = 0; i < D.bmin.length; i++) { if (r.d.bmin[i] < D.bmin[i]) D.bmin[i] = r.d.bmin[i]; if (r.d.bmax[i] > D.bmax[i]) D.bmax[i] = r.d.bmax[i]; }
        }
      }, stale);
      first = false;

      // narrow every pending rank to the class that holds it
      const next = [], collect = [];
      for (const p of pending) {
        const A = acc[idx.get(key(p))];
        if (A.mn === A.mx) { value.set(p.r, A.mn); continue; }      // only one distinct value left
        const w = (p.hi - p.lo) / Q;
        let cum = p.base, k = 0;
        for (; k < Q - 1 && cum + A.q[k] <= p.r; k++) cum += A.q[k];
        const child = { r: p.r, base: cum, lo: p.lo + k * w, hi: k === Q - 1 ? p.hi : p.lo + (k + 1) * w, closed: p.closed && k === Q - 1 };
        (A.q[k] <= COLLECT || !(child.hi > child.lo) ? collect : next).push(child);
      }
      if (collect.length) {                           // collect the values of small classes and sort them
        const cr = [], cidx = new Map();
        for (const p of collect) if (!cidx.has(key(p))) { cidx.set(key(p), cr.length); cr.push({ lo: p.lo, hi: p.hi, closed: p.closed }); }
        const vals = cr.map(() => []);
        await pass(c, job, () => ({ pass: 3, ranges: cr }), (k, r) => { r.vals.forEach((arr, i) => { vals[i].push(arr); }); }, stale);
        const sortedVals = vals.map((list) => {
          let len = 0; for (const x of list) len += x.length;
          const out = new Float64Array(len); let o = 0;
          for (const x of list) { out.set(x, o); o += x.length; }
          return out.sort();
        });
        for (const p of collect) {
          const s = sortedVals[cidx.get(key(p))];
          value.set(p.r, s[Math.min(s.length - 1, p.r - p.base)]);
        }
      }
      pending = next;
    }

    // median and percentiles from the order statistics (same interpolation as pctl())
    const at = (i) => value.get(i);
    st.median = n % 2 ? at((n - 1) / 2) : (at(n / 2 - 1) + at(n / 2)) / 2;
    st.pct = new Map((want.pct || []).map((p) => {
      const x = (n - 1) * p, i = Math.floor(x), f = x - i;
      return [p, i + 1 < n ? at(i) + f * (at(i + 1) - at(i)) : at(i)];
    }));
    if (st.dur && !(st.dur.tot > 0)) st.dur = null;
    return st;
  }

  /* ---------------------------------------------------------------- events */
  /**
   * Events of [a, b] block by block, with the same result as Filters.events() over the whole range:
   * every block checks only its own values (the margin serves as reference and filter context), runs that touch
   * across a block boundary are joined, then merging (hysteresis) and the minimum duration are applied.
   */
  async function events(c, a, b, stale = null, progress = null) {
    const rule = c.cfg && c.cfg.hl;
    if (!rule || rule.type === 'none') return null;
    const info = await count(c, a, b);
    if (info.i1 <= info.i0) return { events: [], band: null, truncated: false, big: true };
    const nb = Math.max(1, Math.ceil((info.i1 - info.i0) / info.block));
    const job = { i0: info.i0, i1: info.i1, block: info.block, progress, doneBlocks: 0, totalBlocks: nb };
    // reference curve ("deviation from another curve"): its values around the block, with one neighbour each side
    let refFor = null;
    if (rule.type === 'dev' && rule.ref === 'curve') {
      const rc = S.curves.find((x) => x.id === rule.refCurve);
      if (rc && rc.t) {
        refFor = async (blk) => {
          const t0 = blk.t[0], t1 = blk.t[blk.t.length - 1], pad = rc.dt ? rc.dt * 10 : 0;
          if (rc.lazy) {
            const r = await Lazy.rangeCurve(rc, t0 - pad, t1 + pad);
            return { t: r.t, v: r.vf || r.v, dt: rc.dt };
          }
          const lo = Math.max(0, lb(rc.t, t0) - 1), hi = Math.min(rc.n, ub(rc.t, t1) + 1), rv = rc.vf || rc.v;
          return { t: rc.t.slice(lo, hi), v: rv.slice(lo, hi), dt: rc.dt };
        };
      }
    }
    const parts = new Array(nb);
    let truncated = false;
    await pass(c, job, () => ({ pass: 4, rule }), (k, r, off) => {
      parts[k] = r.events.map((e) => ({ ...e, i0: e.i0 + off, i1: e.i1 + off }));
      truncated = truncated || r.truncated;
    }, stale, { margin: rule.type === 'dev' && rule.ref === 'mavg' ? rule.refWin || 36e5 : 0, refFor });

    // join runs across block boundaries (consecutive values, no gap)
    const gap = c.dt ? c.dt * 10 : Infinity, joined = [];
    for (const list of parts) for (const e of list) {
      const p = joined[joined.length - 1];
      if (p && e.i0 <= p.i1 + 1 && e.t0 - p.t1 <= gap) {
        if (e.t1 > p.t1) { p.t1 = e.t1; p.i1 = e.i1; }
        if (e.score > p.score) { p.score = e.score; p.ext = e.ext; p.extT = e.extT; }
      } else joined.push({ ...e });
    }
    // merging with short interruptions and the minimum duration, as in Filters.events()
    let raw = joined;
    const merge = rule.merge || 0, minDur = rule.minDur || 0, step = c.dt || 0;
    if (merge > 0 && raw.length > 1) {
      const m = [raw[0]];
      for (let k = 1; k < raw.length; k++) {
        const p = m[m.length - 1], e = raw[k];
        if (e.t0 - p.t1 <= merge) { p.t1 = e.t1; p.i1 = e.i1; if (e.score > p.score) { p.score = e.score; p.ext = e.ext; p.extT = e.extT; } }
        else m.push(e);
      }
      raw = m;
    }
    const list = [];
    for (const e of raw) {
      const dur = e.t1 - e.t0 + step;
      if (dur >= minDur) list.push({ t0: e.t0, t1: e.t1, i0: e.i0, i1: e.i1, dur, ext: e.ext, extT: e.extT });
      if (list.length >= 20000) { truncated = true; break; }
    }
    const band = rule.type === 'limits' ? { kind: 'const', hi: rule.hi, lo: rule.lo } : null;
    return { events: list, band, truncated, big: true };
  }

  /* ---------------------------------------------------------------- day profile and spectrum */
  /** Day profile of [a, b] block by block: per 15-minute slot sum, count, min and max (all days of the range) */
  async function dayProfile(c, a, b, off, stale = null, progress = null) {
    const info = await count(c, a, b);
    if (info.i1 - info.i0 < 2) return null;
    const nb = Math.max(1, Math.ceil((info.i1 - info.i0) / info.block));
    const job = { i0: info.i0, i1: info.i1, block: info.block, progress, doneBlocks: 0, totalBlocks: nb };
    const bins = 96, out = { sum: new Float64Array(bins), cnt: new Float64Array(bins),
      mn: new Float64Array(bins).fill(Infinity), mx: new Float64Array(bins).fill(-Infinity), blocks: nb };
    await pass(c, job, () => ({ pass: 6, off }), (k, r) => {
      for (let i = 0; i < bins; i++) {
        out.sum[i] += r.sum[i]; out.cnt[i] += r.cnt[i];
        if (r.mn[i] < out.mn[i]) out.mn[i] = r.mn[i]; if (r.mx[i] > out.mx[i]) out.mx[i] = r.mx[i];
      }
    }, stale);
    return out;
  }

  /** Means of [a, b] on an even grid of at most maxN points (block by block), for the spectrum of a very large
      range. Returns { t, v, step, blocks } with NaN where a grid step holds no value. */
  async function resample(c, a, b, maxN = 1 << 21, stale = null, progress = null) {
    const info = await count(c, a, b);
    if (info.i1 - info.i0 < 16) return null;
    const nb = Math.max(1, Math.ceil((info.i1 - info.i0) / info.block));
    const dt = c.dt || (b - a) / (info.i1 - info.i0);
    const step = Math.max(dt, (b - a) / maxN), M = Math.floor((b - a) / step) + 1;
    const sum = new Float64Array(M), cnt = new Float64Array(M);
    const job = { i0: info.i0, i1: info.i1, block: info.block, progress, doneBlocks: 0, totalBlocks: nb };
    await pass(c, job, () => ({ pass: 5, g0: a, step, M }), (k, r) => {
      for (let i = 0; i < r.sum.length; i++) { sum[r.k0 + i] += r.sum[i]; cnt[r.k0 + i] += r.cnt[i]; }
    }, stale);
    const t = new Float64Array(M), v = new Float64Array(M);
    for (let k = 0; k < M; k++) { t[k] = a + (k + 0.5) * step; v[k] = cnt[k] ? sum[k] / cnt[k] : NaN; }
    return { t, v, step, blocks: nb };
  }

  /* Results are kept for the last few ranges (switching tabs, redrawing) */
  const cache = new Map();
  async function cachedStats(c, a, b, stale, progress) {
    const key = [c.id, c.n, c.tmax, a, b, JSON.stringify(c.cfg && c.cfg.filter), JSON.stringify(c.cfg && c.cfg.hl)].join('|');
    if (cache.has(key)) return cache.get(key);
    const st = await stats(c, a, b, { pct: PCT, hist: true, dur: true }, stale, progress);
    if (st && c.cfg && c.cfg.hl && c.cfg.hl.type !== 'none') st.ev = await events(c, a, b, stale, null);
    cache.set(key, st);
    while (cache.size > 8) cache.delete(cache.keys().next().value);
    return st;
  }
  const PCT = [0.05, 0.25, 0.75, 0.95];

  /** Tests only: smaller classes, so that the narrowing passes are exercised with little data */
  function tune(q, collect) { Q = q; COLLECT = collect; }

  return { stats, events, dayProfile, resample, count, cachedStats, tune, clear: () => cache.clear() };
})();
