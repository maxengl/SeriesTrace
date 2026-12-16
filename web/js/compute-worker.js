// SPDX-License-Identifier: MIT
/* SeriesTrace – calculation thread (web worker): filters, events and statistics in the background.
 *
 * Runs in a thread of its own so the window stays responsive during long calculations.
 * Uses the same calculation functions as the window (filters.js) – the results are identical.
 */
'use strict';
self.clamp = (x, a, b) => Math.max(a, Math.min(b, x));
importScripts('../lang/de.js', 'i18n.js', 'filters.js');   // texts (e.g. filter info) + calculations

const bufs = (...arrs) => arrs.filter((a) => a && a.buffer instanceof ArrayBuffer).map((a) => a.buffer);

self.onmessage = (e) => {
  if (e.data && e.data.lang) {                   // language of the window (sent once after start)
    const code = String(e.data.lang);
    if (/^[a-z]{2}$/.test(code) && code !== 'de') { try { importScripts(`../lang/${code}.js`); } catch (err) { /* stay with German */ } }
    I18N.setLanguage(code);
    return;
  }
  const { id, kind, p } = e.data;
  try {
    if (kind === 'filter') {
      const out = Filters.apply({ t: p.t, v: p.v, dt: p.dt, n: p.v.length }, p.cfg);
      if (!out) { self.postMessage({ id, r: { vf: null } }); return; }
      self.postMessage({ id, r: { vf: out, info: out.info || '', replaced: out.replaced } }, bufs(out));
    } else if (kind === 'events') {
      const c = { id: -1, t: p.t, dt: p.dt, n: p.t.length };
      const curves = p.ref ? [{ id: p.rule.refCurve, t: p.ref.t, v: p.ref.v, vf: null, n: p.ref.t.length, dt: p.ref.dt }] : [];
      const r = Filters.events(c, p.vals, p.rule, curves);
      const b = r && r.band;
      self.postMessage({ id, r }, b && b.kind === 'arr' ? bufs(b.hi, b.lo, b.ref).filter((x, i, a) => a.indexOf(x) === i) : []);
    } else if (kind === 'stats') {
      const st = Filters.stats(p.t, p.v, 0, p.v.length, p.withSorted);
      self.postMessage({ id, r: st }, st && st.sorted ? [st.sorted.buffer] : []);
    } else if (kind === 'block') {
      // block-wise statistics: optionally filter the block (with its margin) first, then one pass
      let vals = p.v;
      if (p.cfg) {
        const f = Filters.apply({ t: p.t, v: p.v, dt: p.dt, n: p.v.length }, p.cfg);
        if (f) vals = f;
      }
      self.postMessage({ id, r: Filters.blockPass(p.t, vals, p.opt, p) });
    } else if (kind === 'spectrum') {
      const r = Filters.spectrum(p.t, p.v, 0, p.v.length, p.dt, p.opt);
      self.postMessage({ id, r }, r ? [r.freq.buffer, r.amp.buffer] : []);
    } else {
      throw new Error('Unbekannte Aufgabe: ' + kind);
    }
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
