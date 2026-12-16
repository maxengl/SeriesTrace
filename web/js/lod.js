// SPDX-License-Identifier: MIT
/* SeriesTrace – detail levels (level of detail) for fast drawing of large time series.
 *
 * Idea: for every curve, min/max summaries in fixed time sections (“bins”) are built once – in several
 * levels, each level with four times wider bins. Drawing picks the coarsest level whose bins are still
 * narrower than one pixel column. The effort per frame then only depends on the screen width, not on the
 * amount of data – and the picture is the same, because per pixel column only the minimum, maximum and the
 * first and last value count. Zooming in automatically uses finer levels and finally the original values;
 * no accuracy is lost.
 *
 * Memory: 4 values (Float32) + index (Int32) = 20 bytes per bin; first level ≈ 32 values per bin
 * → about 5 % on top of the 16 bytes per measured value (time + value).
 */
'use strict';

const LOD = (() => {
  const PER_BIN = 32;          // measured values per bin in the finest level (on average)
  const FACTOR = 4;            // each level merges 4 bins
  const MIN_POINTS = 50000;    // smaller curves do not need levels
  const cache = new WeakMap(); // value array -> levels (released together with the array)

  function build(t, v, dt) {
    const n = t.length;
    const span = t[n - 1] - t[0];
    const typical = dt > 0 ? dt : span / Math.max(1, n - 1);
    const w0 = Math.max(1, typical * PER_BIN);
    const origin = Math.floor(t[0] / w0) * w0;
    // finest level directly from the measured values
    let cap = Math.min(n, Math.ceil(span / w0) + 2);
    let idx = new Int32Array(cap), mn = new Float32Array(cap), mx = new Float32Array(cap),
      fv = new Float32Array(cap), lv = new Float32Array(cap);
    let m = 0, cur = -1;
    for (let i = 0; i < n; i++) {
      const y = v[i];
      if (y !== y) continue;
      const b = Math.floor((t[i] - origin) / w0);
      if (b !== cur) {
        if (m === cap) {                                   // (should not happen) double the capacity
          cap *= 2;
          const grow = (a, T) => { const r = new T(cap); r.set(a); return r; };
          idx = grow(idx, Int32Array); mn = grow(mn, Float32Array); mx = grow(mx, Float32Array);
          fv = grow(fv, Float32Array); lv = grow(lv, Float32Array);
        }
        idx[m] = b; mn[m] = mx[m] = fv[m] = lv[m] = y; m++; cur = b;
      } else {
        const k = m - 1;
        if (y < mn[k]) mn[k] = y; else if (y > mx[k]) mx[k] = y;
        lv[k] = y;
      }
    }
    const levels = [{ w: w0, n: m, idx: idx.subarray(0, m), mn: mn.subarray(0, m), mx: mx.subarray(0, m), fv: fv.subarray(0, m), lv: lv.subarray(0, m) }];
    // coarser levels from the next finer one
    while (levels[levels.length - 1].n > 600) {
      const p = levels[levels.length - 1], w = p.w * FACTOR;
      const I = new Int32Array(p.n), A = new Float32Array(p.n), B = new Float32Array(p.n), F = new Float32Array(p.n), L = new Float32Array(p.n);
      let q = 0, c = -1;
      for (let j = 0; j < p.n; j++) {
        const b = Math.floor(p.idx[j] / FACTOR);
        if (b !== c) { I[q] = b; A[q] = p.mn[j]; B[q] = p.mx[j]; F[q] = p.fv[j]; L[q] = p.lv[j]; q++; c = b; }
        else { const k = q - 1; if (p.mn[j] < A[k]) A[k] = p.mn[j]; if (p.mx[j] > B[k]) B[k] = p.mx[j]; L[k] = p.lv[j]; }
      }
      if (q === p.n) break;
      levels.push({ w, n: q, idx: I.slice(0, q), mn: A.slice(0, q), mx: B.slice(0, q), fv: F.slice(0, q), lv: L.slice(0, q) });
    }
    return { origin, levels };
  }

  /** Levels of a value array (built once, then taken from the cache) */
  function get(t, v, dt) {
    if (!t || !v || v.length < MIN_POINTS) return null;
    let p = cache.get(v);
    if (!p || p.t !== t) {
      p = build(t, v, dt);
      p.t = t;
      cache.set(v, p);
    }
    return p;
  }

  /** Coarsest level whose bins are at most maxW wide (null = use the original values) */
  function level(p, maxW) {
    let best = null;
    for (const L of p.levels) if (L.w <= maxW) best = L; else break;
    return best;
  }

  /** First bin with index >= b */
  function lbIdx(L, b) {
    let lo = 0, hi = L.n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (L.idx[m] < b) lo = m + 1; else hi = m; }
    return lo;
  }

  /** Min/max in the time range [t0, t1] – inner bins from the levels, edges from the original values */
  function extent(t, v, dt, t0, t1) {
    const p = get(t, v, dt);
    if (!p) return null;
    const L = level(p, (t1 - t0) / 2000);
    if (!L) return null;
    const b0 = Math.ceil((t0 - p.origin) / L.w), b1 = Math.floor((t1 - p.origin) / L.w);   // fully contained bins [b0, b1)
    if (b1 - b0 < 4) return null;
    let lo = Infinity, hi = -Infinity;
    for (let j = lbIdx(L, b0); j < L.n && L.idx[j] < b1; j++) { if (L.mn[j] < lo) lo = L.mn[j]; if (L.mx[j] > hi) hi = L.mx[j]; }
    const scan = (a, b) => {
      for (let i = lb(t, a), e = ub(t, b); i < e; i++) { const y = v[i]; if (y < lo) lo = y; if (y > hi) hi = y; }
    };
    scan(t0, p.origin + b0 * L.w);
    scan(p.origin + b1 * L.w, t1);
    return [lo, hi];
  }

  return { get, level, lbIdx, extent, MIN_POINTS };
})();
