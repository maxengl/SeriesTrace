// SPDX-License-Identifier: MIT
// Tests für die Signalfilter.  Ausführen:  node --test tests/filters.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
require('./i18n_context')(ctx);          // text library, as in the page
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'filters.js'), 'utf8') + ';this.Filters = Filters;', ctx);
const F = ctx.Filters;

/** Referenz: Hampel-Filter „wie im Lehrbuch“ (Fenster je Wert sortieren) */
function hampelRef(v, k, nsig) {
  const n = v.length, out = Float64Array.from(v), h = k >> 1;
  let replaced = 0;
  const med = (a) => { const m = a.length; return m % 2 ? a[(m - 1) >> 1] : (a[m / 2 - 1] + a[m / 2]) / 2; };
  for (let i = 0; i < n; i++) {
    const w = Array.from(v.slice(Math.max(0, i - h), Math.min(n, i + h + 1))).sort((a, b) => a - b);
    const md = med(w), mad = med(w.map((x) => Math.abs(x - md)).sort((a, b) => a - b));
    if (mad > 0 && Math.abs(v[i] - md) > nsig * 1.4826 * mad) { out[i] = md; replaced++; }
  }
  return { out, replaced };
}

test('Hampel-Filter liefert dasselbe wie die Referenz', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let trial = 0; trial < 120; trial++) {
    const n = 40 + Math.floor(rnd() * 200), k = [3, 5, 7, 11, 21, 51][trial % 6];
    const v = Float64Array.from({ length: n }, (_, i) => (trial % 3 === 0
      ? Math.round(rnd() * 4)                                   // viele gleiche Werte
      : Math.sin(i / 7) + (rnd() < 0.05 ? 20 * rnd() : rnd() * 0.1)));
    const a = F.hampel(v, k, 3), b = hampelRef(v, k, 3);
    assert.strictEqual(a.replaced, b.replaced, `Versuch ${trial}`);
    assert.deepStrictEqual(Array.from(a), Array.from(b.out), `Versuch ${trial}`);
  }
});

test('Hampel-Filter ist auch bei vielen Werten schnell', () => {
  const n = 1_000_000, v = Float64Array.from({ length: n }, (_, i) => Math.sin(i / 3000) + (i % 9973 === 0 ? 30 : 0));
  const t = Date.now();
  const r = F.hampel(v, 401, 3);
  assert.ok(r.replaced > 0);
  assert.ok(Date.now() - t < 15000, 'dauert zu lange');
});
