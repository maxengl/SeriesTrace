// SPDX-License-Identifier: MIT
/* SeriesTrace – signal filters and event rules (pure calculation functions)
 *
 * All functions work on Float64Array t (ms) and v and return new arrays.
 * The original signal is always kept unchanged.
 */
'use strict';

const Filters = (() => {
  const MAX_SORT_WIN = 401;          // upper limit for median / Hampel windows (points)

  /** Window width (time) -> odd number of points */
  function points(dt, ms, max = 4001) {
    const k = dt ? Math.round(ms / dt) : 5;
    return clamp(k % 2 ? k : k + 1, 3, max | 1);
  }

  /** Moving average, centred, time window (handles irregular spacing) */
  function movingAverage(t, v, win) {
    const n = v.length, out = new Float64Array(n), h = win / 2;
    let lo = 0, hi = 0, sum = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const a = t[i] - h, b = t[i] + h;
      while (hi < n && t[hi] <= b) { sum += v[hi]; hi++; cnt++; }
      while (t[lo] < a) { sum -= v[lo]; lo++; cnt--; }
      if (i % 4096 === 0) { sum = 0; for (let j = lo; j < hi; j++) sum += v[j]; }   // avoid rounding drift
      out[i] = sum / cnt;
    }
    return out;
  }

  // sorted window for median calculations
  function insSorted(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } a.splice(lo, 0, x); }
  function remSorted(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } a.splice(lo, 1); }
  const medOf = (a) => { const m = a.length; return m % 2 ? a[(m - 1) >> 1] : (a[m / 2 - 1] + a[m / 2]) / 2; };

  /** Moving median (k points, odd) – removes spikes, keeps steps */
  function movingMedian(v, k) {
    k = Math.min(k, MAX_SORT_WIN);
    const n = v.length, out = new Float64Array(n), h = k >> 1, win = [];
    let lo = 0, hi = -1;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - h), b = Math.min(n - 1, i + h);
      while (hi < b) insSorted(win, v[++hi]);
      while (lo < a) remSorted(win, v[lo++]);
      out[i] = medOf(win);
    }
    return out;
  }

  /** k-th smallest (0-based) deviation |x − med| in the sorted window win – without sorting.
   *  Left of the median the distances grow to the left, right of it to the right: two sorted sequences,
   *  the k-th smallest element is found by binary search (O(log m) instead of O(m log m)). */
  function kthDev(win, med, c, k) {
    const m = win.length, na = c, nb = m - c;
    const L = (i) => med - win[c - 1 - i], R = (i) => win[c + i] - med;
    let lo = Math.max(0, k + 1 - nb), hi = Math.min(k + 1, na);
    while (lo < hi) {
      const x = (lo + hi) >> 1, y = k + 1 - x;
      if (y > 0 && L(x) < R(y - 1)) lo = x + 1; else hi = x;
    }
    const x = lo, y = k + 1 - x;
    return Math.max(x > 0 ? L(x - 1) : -Infinity, y > 0 ? R(y - 1) : -Infinity);
  }

  /** Hampel filter: replace outliers (> nsig · robust spread from the local median) by the median */
  function hampel(v, k, nsig) {
    k = Math.min(k, MAX_SORT_WIN);
    const n = v.length, out = new Float64Array(v), h = k >> 1, win = [];
    let lo = 0, hi = -1, replaced = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - h), b = Math.min(n - 1, i + h);
      while (hi < b) insSorted(win, v[++hi]);
      while (lo < a) remSorted(win, v[lo++]);
      const med = medOf(win), m = win.length;
      let c = 0, cHi = m;                             // first position with win[c] >= med
      while (c < cHi) { const q = (c + cHi) >> 1; if (win[q] < med) c = q + 1; else cHi = q; }
      const mad = m % 2 ? kthDev(win, med, c, (m - 1) >> 1) : (kthDev(win, med, c, m / 2 - 1) + kthDev(win, med, c, m / 2)) / 2;
      if (mad > 0 && Math.abs(v[i] - med) > nsig * 1.4826 * mad) { out[i] = med; replaced++; }
    }
    out.replaced = replaced;
    return out;
  }

  /** PT1 / exponential smoothing with time constant tau; two-sided = without phase lag */
  function pt1(t, v, tau, twoSided) {
    const n = v.length, out = new Float64Array(n);
    if (!n) return out;
    let y = v[0]; out[0] = y;
    for (let i = 1; i < n; i++) { y += (1 - Math.exp(-(t[i] - t[i - 1]) / tau)) * (v[i] - y); out[i] = y; }
    if (twoSided) {
      y = out[n - 1];
      for (let i = n - 2; i >= 0; i--) { y += (1 - Math.exp(-(t[i + 1] - t[i]) / tau)) * (out[i] - y); out[i] = y; }
    }
    return out;
  }

  /** Savitzky-Golay (quadratic): smooths, but keeps peak height and shape better than a mean */
  function savgol(v, k) {
    const n = v.length, m = k >> 1, out = new Float64Array(v);
    if (n < k) return out;
    const den = (2 * m - 1) * (2 * m + 1) * (2 * m + 3), c = new Float64Array(k);
    for (let j = -m; j <= m; j++) c[j + m] = (3 * (3 * m * m + 3 * m - 1) - 15 * j * j) / den;
    for (let i = m; i < n - m; i++) {
      let s = 0;
      for (let j = 0; j < k; j++) s += c[j] * v[i - m + j];
      out[i] = s;
    }
    for (let i = 0; i < m; i++) {           // edges: smaller window (mean)
      let s = 0, s2 = 0;
      for (let j = 0; j <= i * 2; j++) s += v[j];
      for (let j = n - 1 - i * 2; j < n; j++) s2 += v[j];
      out[i] = s / (i * 2 + 1); out[n - 1 - i] = s2 / (i * 2 + 1);
    }
    return out;
  }

  /** Filter chain as configured; returns null if no filter is active */
  function apply(c, f) {
    if (!f || !c.t || !c.n) return null;
    const useOut = f.outlier && f.outlier.on;
    const sm = f.smooth && f.smooth.type !== 'none' ? f.smooth : null;
    if (!useOut && !sm) return null;
    let v = c.v, info = [];
    if (useOut) {
      const k = points(c.dt, f.outlier.win || 6e5, MAX_SORT_WIN);
      v = hampel(v, k, f.outlier.sigma || 3);
      info.push(T('filters.ausreisserErsetzt', { p0: v.replaced.toLocaleString(LOCALE) }));
    }
    if (sm) {
      const win = sm.win || 3e5;
      switch (sm.type) {
        case 'mavg': v = movingAverage(c.t, v, win); break;
        case 'median': v = movingMedian(v, points(c.dt, win, MAX_SORT_WIN)); break;
        case 'pt1': v = pt1(c.t, v, sm.tau || win, sm.twoSided !== false); break;
        case 'savgol': v = savgol(v, points(c.dt, win)); break;
        default: break;
      }
    }
    v.info = info.join(', ');
    return v;
  }

  /* ------------------------------------------------------------- events */

  /** Reference values (array) for the deviation rule */
  function reference(c, vals, rule, curves) {
    const n = c.n;
    if (rule.ref === 'value') return null;                   // constant set point
    if (rule.ref === 'mavg') return movingAverage(c.t, vals, rule.refWin || 36e5);
    if (rule.ref === 'curve') {
      const rc = curves.find((x) => x.id === rule.refCurve);
      const out = new Float64Array(n).fill(NaN);
      if (!rc || !rc.t || !rc.n) return out;
      const rv = rc.vf || rc.v, rt = rc.t, thr = rc.dt ? rc.dt * 10 : Infinity;
      let j = 0;
      for (let i = 0; i < n; i++) {
        const t = c.t[i];
        while (j < rc.n - 1 && rt[j + 1] <= t) j++;
        if (t < rt[0] || t > rt[rc.n - 1]) continue;
        if (j < rc.n - 1 && rt[j + 1] > rt[j]) {
          if (rt[j + 1] - rt[j] > thr) continue;
          const f = (t - rt[j]) / (rt[j + 1] - rt[j]);
          out[i] = rv[j] + f * (rv[j + 1] - rv[j]);
        } else out[i] = rv[j];
      }
      return out;
    }
    return null;
  }

  /**
   * Ereignisse berechnen.
   * rule.type: 'limits' {hi, lo} | 'dev' {ref, refValue, refWin, refCurve, mode 'pct'|'abs', tol, dir} | 'grad' {rate, per}
   * Ergebnis: { events:[{t0,t1,i0,i1,ext,extT}], band }
   */
  function events(c, vals, rule, curves, from = 0, to = c.n) {
    // from/to: only values with index [from, to) are checked (blocks of large ranges, see blockPass);
    // the values around them still serve as reference (moving average) and as gradient partner
    if (!rule || rule.type === 'none' || !c.t || !c.n) return null;
    const t = c.t, n = c.n, flag = new Uint8Array(n);
    let band = null;
    const score = new Float64Array(n);          // strength of the violation (for the extreme value)

    if (rule.type === 'limits') {
      const hi = rule.hi, lo = rule.lo;
      for (let i = from; i < to; i++) {
        const x = vals[i];
        if (hi != null && x > hi) { flag[i] = 1; score[i] = x - hi; }
        else if (lo != null && x < lo) { flag[i] = 1; score[i] = lo - x; }
      }
      band = { kind: 'const', hi, lo };
    } else if (rule.type === 'dev') {
      const ref = reference(c, vals, rule, curves);
      const pct = rule.mode !== 'abs', tol = rule.tol ?? 10, dir = rule.dir || 'both';
      const up = new Float64Array(n).fill(NaN), dn = new Float64Array(n).fill(NaN);
      for (let i = from; i < to; i++) {
        const r = ref ? ref[i] : rule.refValue;
        if (r == null || r !== r) { up[i] = dn[i] = NaN; continue; }
        const w = pct ? Math.abs(r) * tol / 100 : tol;
        up[i] = r + w; dn[i] = r - w;
        const x = vals[i];
        if ((dir !== 'below' && x > up[i]) || (dir !== 'above' && x < dn[i])) {
          flag[i] = 1; score[i] = Math.abs(x - r);
        }
      }
      band = ref ? { kind: 'arr', hi: dir !== 'below' ? up : null, lo: dir !== 'above' ? dn : null, ref }
        : { kind: 'const', hi: dir !== 'below' ? up[0] : null, lo: dir !== 'above' ? dn[0] : null, ref: rule.refValue };
    } else if (rule.type === 'grad') {
      const per = rule.per || 6e4, rate = Math.abs(rule.rate ?? 1);
      for (let i = Math.max(1, from); i < to; i++) {
        const dt = t[i] - t[i - 1];
        if (dt <= 0) continue;
        const g = Math.abs(vals[i] - vals[i - 1]) / dt * per;
        if (g > rate) { flag[i] = flag[i - 1] = 1; score[i] = Math.max(score[i], g); }
      }
    }

    // build connected ranges
    const gap = c.dt ? c.dt * 10 : Infinity, minDur = rule.minDur || 0, merge = rule.merge || 0;
    const step = c.dt || 0;
    let raw = [];
    let i = 0;
    while (i < n && raw.length < 200000) {
      if (!flag[i]) { i++; continue; }
      let j = i, best = i;
      while (j + 1 < n && flag[j + 1] && t[j + 1] - t[j] <= gap) { j++; if (score[j] > score[best]) best = j; }
      raw.push({ t0: t[i], t1: t[j], i0: i, i1: j, best });
      i = j + 1;
    }
    // merge events with short interruptions (hysteresis against flutter)
    if (merge > 0 && raw.length > 1) {
      const m = [raw[0]];
      for (let k = 1; k < raw.length; k++) {
        const p = m[m.length - 1], e = raw[k];
        if (e.t0 - p.t1 <= merge) { p.t1 = e.t1; p.i1 = e.i1; if (score[e.best] > score[p.best]) p.best = e.best; }
        else m.push(e);
      }
      raw = m;
    }
    const list = [];
    for (const e of raw) {
      const dur = e.t1 - e.t0 + step;
      if (dur >= minDur) list.push({ t0: e.t0, t1: e.t1, i0: e.i0, i1: e.i1, dur, ext: vals[e.best], extT: t[e.best], score: score[e.best] });
      if (list.length >= 20000) break;
    }
    return { events: list, band, truncated: list.length >= 20000 };
  }

  /* ------------------------------------------------------------- statistics */

  /** Key figures for t/v in the index range [lo, hi). withSorted: also return the sorted values (percentiles / distribution) */
  function stats(t, v, lo, hi, withSorted) {
    const n = hi - lo;
    if (n <= 0) return null;
    let mn = Infinity, mx = -Infinity, mnT = 0, mxT = 0, mean = 0, M2 = 0;
    for (let i = lo; i < hi; i++) {
      const x = v[i];
      if (x < mn) { mn = x; mnT = t[i]; }
      if (x > mx) { mx = x; mxT = t[i]; }
      const d = x - mean; mean += d / (i - lo + 1); M2 += d * (x - mean);
    }
    const sorted = v.slice(lo, hi).sort();
    const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    let tw = mean;
    if (n > 1) {
      let area = 0;
      for (let i = lo + 1; i < hi; i++) area += (v[i] + v[i - 1]) / 2 * (t[i] - t[i - 1]);
      const span = t[hi - 1] - t[lo];
      if (span > 0) tw = area / span;
    }
    const st = { n, mn, mx, mnT, mxT, range: mx - mn, mean, median, std: n > 1 ? Math.sqrt(M2 / (n - 1)) : 0, tw,
      first: v[lo], last: v[hi - 1], delta: v[hi - 1] - v[lo] };
    if (withSorted) st.sorted = sorted;
    return st;
  }

  /* ---------------------------------------------------------------- spectral analysis (FFT) */
  /** Radix-2 FFT, in place (re/im of equal length, power of two) */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {               // bit reversal
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half;
          const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }

  /**
   * Amplitude spectrum after Welch.
   * 1. resample evenly (sampling interval dt; gaps bridged linearly, their share is reported)
   * 2. segments with 50 % overlap, remove mean and linear trend per segment, Hann window
   * 3. average the powers → amplitude in the unit of the signal (a sine ±A gives a peak ≈ A)
   * Result: frequencies in 1/s, amplitudes, the strongest periods.
   */
  function spectrum(t, v, lo, hi, dt, opt = {}) {
    if (!(dt > 0)) {                                    // sampling interval: median of the spacing
      const d = [];
      for (let i = lo + 1; i < hi && d.length < 20000; i += Math.max(1, ((hi - lo) / 20000) | 0)) d.push(t[i] - t[i - 1]);
      d.sort((x, y) => x - y); dt = d[d.length >> 1];
    }
    if (!(dt > 0)) return null;
    const t0 = t[lo], N = Math.floor((t[hi - 1] - t0) / dt) + 1;
    if (!(N >= 16)) return null;
    const MAXN = 1 << 23;                               // ~8 million samples; coarser sampling above that
    const stride = N > MAXN ? Math.ceil(N / MAXN) : 1, step = dt * stride, M = Math.floor((N - 1) / stride) + 1;
    const x = new Float64Array(M);
    let j = lo, gapS = 0, valid = 0;
    const gapLim = dt * 10;
    for (let k = 0; k < M; k++) {                      // linear interpolation onto the even grid
      const tk = t0 + k * step;
      while (j + 1 < hi && t[j + 1] <= tk) j++;
      let a = j, b = Math.min(j + 1, hi - 1);
      while (a > lo && v[a] !== v[a]) a--;              // skip invalid values
      while (b < hi - 1 && v[b] !== v[b]) b++;
      const va = v[a], vb = v[b];
      if (va !== va && vb !== vb) { x[k] = NaN; gapS++; continue; }
      if (t[b] - t[a] > gapLim) gapS++; else valid++;
      x[k] = va !== va ? vb : vb !== vb || t[b] === t[a] ? va : va + (vb - va) * (tk - t[a]) / (t[b] - t[a]);
    }
    for (let k = 0, last = NaN; k < M; k++) { if (x[k] !== x[k]) x[k] = last; else last = x[k]; }   // remaining gaps: last value
    for (let k = M - 1, nxt = NaN; k >= 0; k--) { if (x[k] !== x[k]) x[k] = nxt; else nxt = x[k]; }
    if (x[0] !== x[0]) return null;
    // segment length: power of two, ≥ 8 segments if possible, at most 65 536 values
    // normal: segments ≥ ⅓ of the range (several segments averaged, calm picture); fine: one segment as long as possible
    let L = 1;
    while (L * 2 <= M) L *= 2;                          // largest power of two ≤ M
    if (opt.resolution !== 'fine') { while (L / 2 >= M / 3 && L > 256) L /= 2; }
    if (L > 65536) L = 65536;
    if (L < 16) return null;
    const hop = L >> 1, total = Math.max(1, Math.floor((M - L) / hop) + 1);
    const maxSeg = opt.maxSeg || 96, segs = Math.min(total, maxSeg);
    const win = new Float64Array(L);
    let wsum = 0;
    for (let i = 0; i < L; i++) { win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / L); wsum += win[i]; }
    const P = new Float64Array(L / 2 + 1), re = new Float64Array(L), im = new Float64Array(L);
    const xm = (L - 1) / 2, sxx = L * (L * L - 1) / 12;
    for (let s = 0; s < segs; s++) {
      const st = segs === 1 ? 0 : Math.round(s * (total - 1) / (segs - 1)) * hop;
      let mean = 0, sxy = 0;
      for (let i = 0; i < L; i++) mean += x[st + i];
      mean /= L;
      for (let i = 0; i < L; i++) sxy += (i - xm) * (x[st + i] - mean);
      const slope = sxy / sxx;
      for (let i = 0; i < L; i++) { re[i] = (x[st + i] - mean - slope * (i - xm)) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k <= L / 2; k++) P[k] += re[k] * re[k] + im[k] * im[k];
    }
    const amp = new Float64Array(L / 2 + 1), freq = new Float64Array(L / 2 + 1), fs = 1000 / step;   // Abtastrate in 1/s
    for (let k = 0; k <= L / 2; k++) {
      amp[k] = (k === 0 || k === L / 2 ? 1 : 2) * Math.sqrt(P[k] / segs) / wsum;
      freq[k] = k * fs / L;
    }
    // strongest peaks (local maxima clearly above their surroundings)
    const peaks = [];
    for (let k = 2; k < L / 2 - 1; k++) {
      if (amp[k] > amp[k - 1] && amp[k] >= amp[k + 1]) peaks.push(k);
    }
    peaks.sort((p, q) => amp[q] - amp[p]);
    const med = Float64Array.from(amp.subarray(1)).sort()[(L / 4) | 0] || 0;    // noise level (median)
    const top = [];
    for (const k of peaks) {
      if (top.length >= 5 || amp[k] < med * 6 || amp[k] < amp[peaks[0]] * 0.03) break;
      if (top.some((q) => Math.abs(q.k - k) <= 3 || Math.abs(q.k - k) / k < 0.04)) continue;
      // refine the peak position (parabola through three points)
      // refine the peak position (parabola through the logarithms of three points) and correct the amplitude for the window loss
      const la = Math.log(amp[k - 1] || 1e-300), lb2 = Math.log(amp[k]), lc = Math.log(amp[k + 1] || 1e-300);
      const den = la - 2 * lb2 + lc, d = den ? Math.max(-0.5, Math.min(0.5, 0.5 * (la - lc) / den)) : 0;
      const wd = Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d));   // Hann: loss between two sampling points
      const f = (k + d) * fs / L;
      top.push({ k, f, period: 1000 / f, amp: amp[k] / wd, top: amp[k] });
    }
    return { freq, amp, peaks: top, fs, L, segs, total, stride, step,
      gapShare: M ? gapS / M : 0, samples: M };
  }

  /* ---------------------------------------------------------------- block-wise statistics (stage 3) */
  /**
   * One pass over one block of a large range. The arrays hold the block [o0, o1) plus context (filter margin
   * and one value on each side). Results of all blocks are merged by Lazy.bigStats() - exactly the same key
   * figures as Filters.stats() over the whole range.
   *   pass 1: count, min/max with time, mean/M2 (Welford), area (trapezoid) for the time-weighted mean, first/last
   *   pass 2: counts in Q value classes (quantiles), histogram classes, duration-curve classes (time-weighted)
   *   pass 3: the values inside the classes that hold the wanted quantiles (exact median / percentiles)
   * p: { o0, o1, pairFirst (pair with the value before o0 counts), pass, …pass options }
   */
  function blockPass(t, v, p, extra = {}) {
    const { o0, o1 } = p;
    if (p.pass === 1) {
      let n = 0, mn = Infinity, mx = -Infinity, mnT = 0, mxT = 0, mean = 0, M2 = 0, area = 0;
      for (let i = o0; i < o1; i++) {
        const x = v[i];
        if (x < mn) { mn = x; mnT = t[i]; }
        if (x > mx) { mx = x; mxT = t[i]; }
        n++; const d = x - mean; mean += d / n; M2 += d * (x - mean);
        if (i > o0 || p.pairFirst) area += (x + v[i - 1]) / 2 * (t[i] - t[i - 1]);
      }
      return { n, mn, mx, mnT, mxT, mean, M2, area, first: v[o0], last: v[o1 - 1], t0: t[o0], t1: t[o1 - 1] };
    }
    // classes of a value range [lo, hi) (or [lo, hi] if closed); the class edges lo + k·w are computed the same
    // way here and in Big.stats(), so a value always lands in the class the narrowing expects
    const ranges = (p.ranges || []).map((r) => ({ ...r, w: (r.hi - r.lo) / (p.Q || 1) }));
    const classOf = (x, r) => {
      if (!(x >= r.lo && (x < r.hi || (r.closed && x === r.hi)))) return -1;
      const Q = p.Q;
      let k = Math.floor((x - r.lo) / r.w);
      if (!(k >= 0)) k = 0; else if (k > Q - 1) k = Q - 1;
      if (k > 0 && x < r.lo + k * r.w) k--;
      else if (k < Q - 1 && x >= r.lo + (k + 1) * r.w) k++;
      return k;
    };
    if (p.pass === 2) {
      const out = { ranges: ranges.map(() => ({ q: new Float64Array(p.Q), mn: Infinity, mx: -Infinity })) };
      for (let j = 0; j < ranges.length; j++) {
        const r = ranges[j], o = out.ranges[j];
        for (let i = o0; i < o1; i++) {
          const x = v[i], k = classOf(x, r);
          if (k < 0) continue;
          o.q[k]++;
          if (x < o.mn) o.mn = x; if (x > o.mx) o.mx = x;
        }
      }
      if (p.hnb) {                                      // histogram as drawn in the "Verteilung" tab
        const h = new Float64Array(p.hnb);
        for (let i = o0; i < o1; i++) {
          const k = Math.floor((v[i] - p.hb0) / p.hstep);
          if (k >= 0) h[Math.min(p.hnb - 1, k)]++;
        }
        out.h = h;
      }
      if (p.dnb) {                                      // duration curve (same rules as durationData)
        const nb = p.dnb, span = p.dmax - p.dmin, k0 = span > 0 ? (nb - 1e-9) / span : 0;
        const w = new Float64Array(nb), bmin = new Float64Array(nb).fill(Infinity), bmax = new Float64Array(nb).fill(-Infinity);
        let tot = 0;
        for (let i = o0; i < o1; i++) {
          const x = v[i];
          if (!(x >= p.dmin && x <= p.dmax)) continue;
          let d = i + 1 < t.length ? Math.min(t[i + 1], p.B) - t[i] : p.hold;
          if (d > p.gap || d <= 0) d = p.hold;
          const c = Math.min(nb - 1, ((x - p.dmin) * k0) | 0);
          w[c] += d; tot += d;
          if (x < bmin[c]) bmin[c] = x; if (x > bmax[c]) bmax[c] = x;
        }
        out.d = { w, bmin, bmax, tot };
      }
      return out;
    }
    // pass 4: events of the block (connected only within the block, without minimum duration and merging –
    // Big.events() joins them across block boundaries and applies both afterwards)
    if (p.pass === 4) {
      const c = { id: -1, t, dt: extra.dt, n: t.length };
      const curves = extra.ref ? [{ id: p.rule.refCurve, t: extra.ref.t, v: extra.ref.v, vf: null, n: extra.ref.t.length, dt: extra.ref.dt }] : [];
      const r = events(c, v, { ...p.rule, minDur: 0, merge: 0 }, curves, o0, o1);
      return { events: r ? r.events.map(({ t0, t1, i0, i1, ext, extT, score }) => ({ t0, t1, i0, i1, ext, extT, score })) : [],
        truncated: !!(r && r.truncated) };
    }
    // pass 5: means on an even time grid (t0 + k·step), for the spectrum of a very large range: the block means
    // are an anti-alias filter, so the grid can be much coarser than the data without folding back short periods
    if (p.pass === 5) {
      const { g0, step, M } = p;
      let k0 = Infinity, k1 = -1;
      for (let i = o0; i < o1; i++) {
        const k = Math.floor((t[i] - g0) / step);
        if (k >= 0 && k < M && v[i] === v[i]) { if (k < k0) k0 = k; if (k > k1) k1 = k; }
      }
      if (k1 < 0) return { k0: 0, sum: new Float64Array(0), cnt: new Float64Array(0) };
      const sum = new Float64Array(k1 - k0 + 1), cnt = new Float64Array(k1 - k0 + 1);
      for (let i = o0; i < o1; i++) {
        const k = Math.floor((t[i] - g0) / step), x = v[i];
        if (k >= k0 && k <= k1 && x === x) { sum[k - k0] += x; cnt[k - k0]++; }
      }
      return { k0, sum, cnt };
    }
    // pass 6: day profile – sum, count, min, max per 15-minute slot of the day (same grid as renderDayProfile)
    if (p.pass === 6) {
      const D = 864e5, bins = 96, bw = D / bins, off = p.off;
      const sum = new Float64Array(bins), cnt = new Float64Array(bins), mn = new Float64Array(bins).fill(Infinity), mx = new Float64Array(bins).fill(-Infinity);
      for (let i = o0; i < o1; i++) {
        const x = v[i];
        if (x !== x) continue;
        const tod = (((t[i] - off) % D) + D) % D, k = Math.min(bins - 1, Math.floor(tod / bw));
        sum[k] += x; cnt[k]++; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x;
      }
      return { sum, cnt, mn, mx };
    }
    // pass 3: the values inside the given classes (they are small enough to be sorted directly)
    const vals = ranges.map(() => []);
    for (let j = 0; j < ranges.length; j++) {
      const r = ranges[j], list = vals[j];
      for (let i = o0; i < o1; i++) { const x = v[i]; if (x >= r.lo && (x < r.hi || (r.closed && x === r.hi))) list.push(x); }
    }
    return { vals: vals.map((l) => Float64Array.from(l)) };
  }

  return { apply, events, points, movingAverage, hampel, stats, spectrum, fft, blockPass };
})();
