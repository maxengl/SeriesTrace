// SPDX-License-Identifier: MIT
// Tests for the block-wise calculation of large ranges (Big.stats).  Run:  node --test tests/blockstats.test.js
// The server side (/api/count, /api/block) is emulated in memory with the same rules as store.DiskCurve.block().
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { clamp: (x, a, b) => Math.max(a, Math.min(b, x)), console };
require('./i18n_context')(ctx);
const js = (f) => fs.readFileSync(path.join(__dirname, '..', 'web', 'js', f), 'utf8');
vm.runInContext(js('filters.js') + ';this.Filters = Filters;', ctx);

/** Fake server: one curve with t/v; block size BLOCK values */
function setup(t, v, BLOCK, margin = 0) {
  const lbA = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; };
  const ubA = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; };
  ctx.authHeaders = () => ({});
  ctx.fetch = async (url) => {
    const q = new URL('http://x' + url).searchParams;
    if (url.startsWith('/api/count')) {
      const i0 = lbA(t, +q.get('t0')), i1 = ubA(t, +q.get('t1'));
      return { ok: true, json: async () => ({ i0, i1, limit: 10, block: BLOCK }) };
    }
    const i0 = +q.get('i0'), i1 = +q.get('i1'), m = +q.get('m'), n = t.length;
    let a = i0, b = i1;
    if (m > 0) { a = lbA(t.subarray(0, i0), t[i0] - m); b = i1 + ubA(t.subarray(i1), t[i1 - 1] + m); }
    a = Math.max(0, a - 1); b = Math.min(n, b + 1);
    const buf = new ArrayBuffer(16 + 16 * (b - a));
    new Uint32Array(buf, 0, 4).set([b - a, i0 - a, i1 - a, 0]);
    new Float64Array(buf, 16, b - a).set(t.subarray(a, b));
    new Float64Array(buf, 16 + 8 * (b - a), b - a).set(v.subarray(a, b));
    return { ok: true, arrayBuffer: async () => buf };
  };
  ctx.Compute = { size: 3, isCancel: () => false,
    run: async (key, kind, p) => {
      const f = p.cfg ? ctx.Filters.apply({ t: p.t, v: p.v, dt: p.dt, n: p.v.length }, p.cfg) : null;
      return ctx.Filters.blockPass(p.t, f || p.v, p.opt, p);
    } };
  ctx.Lazy = { filterMargin: () => margin };
  ctx.niceStep = (span, n) => { const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
  ctx.histBins = (n, lo, hi) => {
    const step = hi > lo ? ctx.niceStep(hi - lo, Math.min(40, Math.max(8, Math.round(Math.sqrt(n))))) : 1;
    const b0 = Math.floor(lo / step) * step, nb = Math.max(1, Math.ceil((hi - b0) / step + 1e-9) || 1);
    return { step, b0, nb };
  };
  if (!ctx.Big) vm.runInContext(js('blockstats.js') + ';this.Big = Big;', ctx);
  ctx.Big.tune(16, 50);                       // few classes, small collect limit: several narrowing passes
  return ctx.Big;
}
const pctl = (s, p) => { const n = s.length, x = (n - 1) * p, i = Math.floor(x), f = x - i; return i + 1 < n ? s[i] + f * (s[i + 1] - s[i]) : s[i]; };
const close = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)), `${msg}: ${a} vs ${b}`);

function data(n, kind) {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const t = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = 1.7e12 + i * 60000 + (i % 7 === 0 ? 30000 : 0);
    v[i] = kind === 'steps' ? Math.round(rnd() * 4) : kind === 'const' ? 3.5 : Math.sin(i / 50) * 20 + rnd() * 3 + (i % 997 === 0 ? 500 : 0);
  }
  return { t, v };
}

for (const kind of ['noise', 'steps', 'const']) {
  test(`block-wise key figures equal the whole-range calculation (${kind})`, async () => {
    const { t, v } = data(5003, kind);
    const Big = setup(t, v, 700);
    const a = t[123], b = t[4900];
    const st = await Big.stats({ id: 1, dt: 60000, cfg: { filter: {} } }, a, b, { pct: [0.05, 0.25, 0.75, 0.95], hist: true, dur: true });
    const lo = 123, hi = 4901, ref = ctx.Filters.stats(t, v, lo, hi, true);
    for (const k of ['n', 'mn', 'mx', 'mnT', 'mxT', 'first', 'last']) assert.strictEqual(st[k], ref[k], k);
    for (const k of ['mean', 'std', 'tw', 'median']) close(st[k], ref[k], k);
    for (const p of [0.05, 0.25, 0.75, 0.95]) close(st.pct.get(p), pctl(ref.sorted, p), 'P' + p);
    const h = ctx.histBins(ref.n, ref.sorted[0], ref.sorted[ref.n - 1]), counts = new Array(h.nb).fill(0);
    for (const x of ref.sorted) counts[Math.min(h.nb - 1, Math.floor((x - h.b0) / h.step))]++;
    assert.deepStrictEqual(Array.from(st.hist.counts), counts);
    // duration curve: same rule as durationData() – every value counts until the next one (at most until b)
    let tot = 0;
    for (let i = lo; i < hi; i++) { let d = Math.min(t[i + 1], b) - t[i]; if (d > 600000 || d <= 0) d = 60000; tot += d; }
    close(st.dur.tot, tot, 'duration total');
  });
}

test('block-wise calculation with a filter uses the block margins', async () => {
  const { t, v } = data(3000, 'noise');
  const margin = 10 * 60000;
  const Big = setup(t, v, 400, margin);
  const filter = { smooth: { type: 'ma', win: margin } };
  const st = await Big.stats({ id: 1, dt: 60000, cfg: { filter } }, t[0], t[2999], { pct: [0.25], hist: false, dur: false });
  const f = ctx.Filters.apply({ t, v, dt: 60000, n: v.length }, filter) || v;
  const ref = ctx.Filters.stats(t, f, 0, 3000, true);
  for (const k of ['mean', 'std', 'tw', 'median']) close(st[k], ref[k], k);
  close(st.pct.get(0.25), pctl(ref.sorted, 0.25), 'P25');
});

/* ---------------------------------------------------------------- events block by block */
const RULES = {
  limits: { type: 'limits', hi: 18, lo: -18, minDur: 3 * 60000, merge: 5 * 60000 },
  grad: { type: 'grad', rate: 4, per: 60000, minDur: 0, merge: 0 },
  mavg: { type: 'dev', ref: 'mavg', refWin: 30 * 60000, mode: 'abs', tol: 4, dir: 'both', minDur: 0, merge: 2 * 60000 },
  curve: { type: 'dev', ref: 'curve', refCurve: 2, mode: 'pct', tol: 15, dir: 'above', minDur: 60000, merge: 0 },
};
for (const [name, rule] of Object.entries(RULES)) {
  test(`block-wise events equal the whole-range events (${name})`, async () => {
    const { t, v } = data(5003, 'noise');
    const rt = t.filter((_, i) => i % 3 === 0), rv = Float64Array.from(rt, (x, i) => Math.sin(i * 3 / 50) * 20 + 2);
    const refCurve = { id: 2, t: rt, v: rv, vf: null, n: rt.length, dt: 180000 };
    const Big = setup(t, v, 333);
    ctx.S = { curves: [refCurve] };
    ctx.lb = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; };
    ctx.ub = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; };
    if (name === 'mavg') ctx.Lazy = { filterMargin: () => 0 };
    const c = { id: 1, dt: 60000, n: t.length, cfg: { filter: {}, hl: rule } };
    const got = await Big.events(c, t[0], t[t.length - 1]);
    const ref = ctx.Filters.events({ id: 1, t, dt: 60000, n: t.length }, v, rule, [refCurve]);
    assert.ok(ref.events.length > 3, 'test data produce events');
    assert.strictEqual(got.events.length, ref.events.length, 'number of events');
    got.events.forEach((e, i) => {
      const r = ref.events[i];
      for (const k of ['t0', 't1', 'i0', 'i1', 'dur', 'ext', 'extT']) assert.strictEqual(e[k], r[k], `${k} of event ${i}`);
    });
  });
}

/* ---------------------------------------------------------------- day profile and resampling block by block */
test('block-wise day profile equals the direct calculation', async () => {
  const { t, v } = data(5003, 'noise');
  const Big = setup(t, v, 333);
  const off = 3 * 3600e3, got = await Big.dayProfile({ id: 1, dt: 60000, cfg: { filter: {} } }, t[0], t[t.length - 1], off);
  const D = 864e5, bw = D / 96, sum = new Float64Array(96), cnt = new Float64Array(96);
  for (let i = 0; i < t.length; i++) { const k = Math.min(95, Math.floor(((((t[i] - off) % D) + D) % D) / bw)); sum[k] += v[i]; cnt[k]++; }
  assert.deepStrictEqual(Array.from(got.cnt), Array.from(cnt));
  for (let k = 0; k < 96; k++) close(got.sum[k], sum[k], 'slot ' + k);
});

test('block-wise resampling gives the means per grid step', async () => {
  const { t, v } = data(5003, 'noise');
  const Big = setup(t, v, 333);
  const a = t[0], b = t[t.length - 1], g = await Big.resample({ id: 1, dt: 60000, cfg: { filter: {} } }, a, b, 500);
  const sum = new Float64Array(g.v.length), cnt = new Float64Array(g.v.length);
  for (let i = 0; i < t.length; i++) { const k = Math.floor((t[i] - a) / g.step); sum[k] += v[i]; cnt[k]++; }
  for (let k = 0; k < g.v.length; k++) if (cnt[k]) close(g.v[k], sum[k] / cnt[k], 'step ' + k);
});
