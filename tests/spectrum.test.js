// SPDX-License-Identifier: MIT
// Tests für Spektralanalyse (FFT) und Detailstufen.  Ausführen:  node --test tests/spectrum.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
require('./i18n_context')(ctx);          // text library, as in the page
const js = (f) => fs.readFileSync(path.join(__dirname, '..', 'web', 'js', f), 'utf8');
vm.runInContext(js('filters.js') + ';this.Filters = Filters;', ctx);
// Detailstufen brauchen lb/ub (Binärsuche) aus util.js
vm.runInContext(`function lb(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function ub(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; }
` + js('lod.js') + ';this.LOD = LOD;', ctx);
const F = ctx.Filters, LOD = ctx.LOD;

test('FFT: einzelne Frequenz liegt im richtigen Bin', () => {
  const n = 64, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos(2 * Math.PI * 5 * i / n);
  F.fft(re, im);
  const mag = Array.from(re, (r, i) => Math.hypot(r, im[i]));
  assert.ok(Math.abs(mag[5] - n / 2) < 1e-9);
  assert.ok(mag[4] < 1e-9 && mag[6] < 1e-9);
});

test('Spektrum findet Tagesrhythmus und 20-min-Takt mit Amplitude', () => {
  const n = 200000, dt = 60000, t = new Float64Array(n), v = new Float64Array(n);
  let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < n; i++) {
    t[i] = i * dt;
    v[i] = 10 + 3 * Math.sin(2 * Math.PI * i * dt / 864e5) + Math.sin(2 * Math.PI * i / 20) + 0.3 * rnd() + i * 1e-5;
  }
  for (let i = 5000; i < 5100; i++) v[i] = NaN;           // Lücke
  const r = F.spectrum(t, v, 0, n, dt);
  assert.ok(r && r.peaks.length >= 2);
  const [p1, p2] = r.peaks;
  assert.ok(Math.abs(p1.period / 864e5 - 1) < 0.01, 'Tag: ' + p1.period);
  assert.ok(Math.abs(p1.amp - 3) < 0.1, 'Amplitude Tag: ' + p1.amp);
  assert.ok(Math.abs(p2.period / 12e5 - 1) < 0.01, '20 min: ' + p2.period);
  assert.ok(Math.abs(p2.amp - 1) < 0.05, 'Amplitude 20 min: ' + p2.amp);
});

test('Spektrum: reines Rauschen ohne festen Rhythmus meldet keine Gipfel', () => {
  const n = 50000, t = new Float64Array(n), v = new Float64Array(n);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < n; i++) { t[i] = i * 1000; v[i] = rnd(); }
  const r = F.spectrum(t, v, 0, n, 1000);
  assert.ok(r && r.peaks.length === 0, JSON.stringify(r.peaks));
});

test('Detailstufen: Min/Max im Bereich identisch zur vollständigen Suche', () => {
  const n = 300000, t = new Float64Array(n), v = new Float64Array(n);
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < n; i++) { t[i] = i * 1000 + (i > 150000 ? 5e6 : 0); v[i] = Math.sin(i / 5000) * 10 + rnd(); }
  v[123456] = 99; v[200001] = -77;                         // einzelne Spitzen dürfen nicht verloren gehen
  for (const [a, b] of [[0, 3e8], [1.2e8, 1.25e8], [7e7, 2.9e8], [1.5e8, 1.6e8]]) {
    const e = LOD.extent(t, v, 1000, a, b);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) if (t[i] >= a && t[i] <= b) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); }
    if (e) {
      assert.ok(Math.abs(e[0] - lo) < 1e-5 * Math.max(1, Math.abs(lo)), `min ${a}-${b}: ${e[0]} vs ${lo}`);
      assert.ok(Math.abs(e[1] - hi) < 1e-5 * Math.max(1, Math.abs(hi)), `max ${a}-${b}: ${e[1]} vs ${hi}`);
    }
  }
});
