// SPDX-License-Identifier: MIT
/* SeriesTrace – Signalfilter und Ereignis-Regeln (reine Rechenfunktionen)
 *
 * Alle Funktionen arbeiten auf Float64Array t (ms) und v und liefern neue Arrays.
 * Das Originalsignal bleibt immer unverändert erhalten.
 */
'use strict';

const Filters = (() => {
  const MAX_SORT_WIN = 401;          // Obergrenze für Median-/Hampel-Fenster (Punkte)

  /** Fensterbreite (Zeit) -> ungerade Punktzahl */
  function points(dt, ms, max = 4001) {
    const k = dt ? Math.round(ms / dt) : 5;
    return clamp(k % 2 ? k : k + 1, 3, max | 1);
  }

  /** Gleitender Mittelwert, zentriert, Zeitfenster (berücksichtigt unregelmäßige Abstände) */
  function movingAverage(t, v, win) {
    const n = v.length, out = new Float64Array(n), h = win / 2;
    let lo = 0, hi = 0, sum = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const a = t[i] - h, b = t[i] + h;
      while (hi < n && t[hi] <= b) { sum += v[hi]; hi++; cnt++; }
      while (t[lo] < a) { sum -= v[lo]; lo++; cnt--; }
      if (i % 4096 === 0) { sum = 0; for (let j = lo; j < hi; j++) sum += v[j]; }   // Rundungsdrift vermeiden
      out[i] = sum / cnt;
    }
    return out;
  }

  // Sortiertes Fenster für Median-Berechnungen
  function insSorted(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } a.splice(lo, 0, x); }
  function remSorted(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } a.splice(lo, 1); }
  const medOf = (a) => { const m = a.length; return m % 2 ? a[(m - 1) >> 1] : (a[m / 2 - 1] + a[m / 2]) / 2; };

  /** Gleitender Median (Punkte k, ungerade) – entfernt Spitzen, erhält Sprünge */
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

  /** k-kleinste (0-basiert) Abweichung |x − med| im sortierten Fenster win – ohne Sortieren.
   *  Links vom Median wachsen die Abstände nach links, rechts nach rechts: zwei sortierte Folgen,
   *  daraus per Binärsuche das k-kleinste Element (O(log m) statt O(m log m)). */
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

  /** Hampel-Filter: Ausreißer (> nsig · robuste Streuung vom lokalen Median) durch Median ersetzen */
  function hampel(v, k, nsig) {
    k = Math.min(k, MAX_SORT_WIN);
    const n = v.length, out = new Float64Array(v), h = k >> 1, win = [];
    let lo = 0, hi = -1, replaced = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - h), b = Math.min(n - 1, i + h);
      while (hi < b) insSorted(win, v[++hi]);
      while (lo < a) remSorted(win, v[lo++]);
      const med = medOf(win), m = win.length;
      let c = 0, cHi = m;                             // erste Position mit win[c] >= med
      while (c < cHi) { const q = (c + cHi) >> 1; if (win[q] < med) c = q + 1; else cHi = q; }
      const mad = m % 2 ? kthDev(win, med, c, (m - 1) >> 1) : (kthDev(win, med, c, m / 2 - 1) + kthDev(win, med, c, m / 2)) / 2;
      if (mad > 0 && Math.abs(v[i] - med) > nsig * 1.4826 * mad) { out[i] = med; replaced++; }
    }
    out.replaced = replaced;
    return out;
  }

  /** PT1 / exponentielle Glättung mit Zeitkonstante tau; zweiseitig = ohne Phasenverzug */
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

  /** Savitzky-Golay (quadratisch): glättet, erhält aber Spitzenhöhe und Form besser als ein Mittelwert */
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
    for (let i = 0; i < m; i++) {           // Ränder: kleineres Fenster (Mittelwert)
      let s = 0, s2 = 0;
      for (let j = 0; j <= i * 2; j++) s += v[j];
      for (let j = n - 1 - i * 2; j < n; j++) s2 += v[j];
      out[i] = s / (i * 2 + 1); out[n - 1 - i] = s2 / (i * 2 + 1);
    }
    return out;
  }

  /** Filterkette laut Konfiguration; liefert null, wenn kein Filter aktiv */
  function apply(c, f) {
    if (!f || !c.t || !c.n) return null;
    const useOut = f.outlier && f.outlier.on;
    const sm = f.smooth && f.smooth.type !== 'none' ? f.smooth : null;
    if (!useOut && !sm) return null;
    let v = c.v, info = [];
    if (useOut) {
      const k = points(c.dt, f.outlier.win || 6e5, MAX_SORT_WIN);
      v = hampel(v, k, f.outlier.sigma || 3);
      info.push(`${v.replaced.toLocaleString('de-DE')} Ausreißer ersetzt`);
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

  /* ------------------------------------------------------------- Ereignisse */

  /** Referenzwerte (Array) für Abweichungs-Regel */
  function reference(c, vals, rule, curves) {
    const n = c.n;
    if (rule.ref === 'value') return null;                   // konstanter Sollwert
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
  function events(c, vals, rule, curves) {
    if (!rule || rule.type === 'none' || !c.t || !c.n) return null;
    const t = c.t, n = c.n, flag = new Uint8Array(n);
    let band = null;
    const score = new Float64Array(n);          // Stärke der Verletzung (für Extremwert)

    if (rule.type === 'limits') {
      const hi = rule.hi, lo = rule.lo;
      for (let i = 0; i < n; i++) {
        const x = vals[i];
        if (hi != null && x > hi) { flag[i] = 1; score[i] = x - hi; }
        else if (lo != null && x < lo) { flag[i] = 1; score[i] = lo - x; }
      }
      band = { kind: 'const', hi, lo };
    } else if (rule.type === 'dev') {
      const ref = reference(c, vals, rule, curves);
      const pct = rule.mode !== 'abs', tol = rule.tol ?? 10, dir = rule.dir || 'both';
      const up = new Float64Array(n), dn = new Float64Array(n);
      for (let i = 0; i < n; i++) {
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
      for (let i = 1; i < n; i++) {
        const dt = t[i] - t[i - 1];
        if (dt <= 0) continue;
        const g = Math.abs(vals[i] - vals[i - 1]) / dt * per;
        if (g > rate) { flag[i] = flag[i - 1] = 1; score[i] = Math.max(score[i], g); }
      }
    }

    // zusammenhängende Bereiche bilden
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
    // Ereignisse mit kurzer Unterbrechung zusammenfassen (Hysterese gegen Flattern)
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
      if (dur >= minDur) list.push({ t0: e.t0, t1: e.t1, i0: e.i0, i1: e.i1, dur, ext: vals[e.best], extT: t[e.best] });
      if (list.length >= 20000) break;
    }
    return { hampel, kthDev, events: list, band, truncated: list.length >= 20000 };
  }

  return { apply, events, points, movingAverage, hampel };
})();
