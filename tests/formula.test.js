// SPDX-License-Identifier: MIT
// Tests für den Formel-Parser.  Ausführen:  node --test tests/formula.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { clamp: (x, a, b) => Math.max(a, Math.min(b, x)) };
require('./i18n_context')(ctx);          // text library, as in the page
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'formula.js'), 'utf8') + ';this.Formula = Formula;', ctx);
const F = ctx.Formula;
const run = (src, vals = []) => F.compile(src).run(vals);

test('Rechenregeln', () => {
  assert.strictEqual(run('1 + 2 * 3'), 7);
  assert.strictEqual(run('(1 + 2) * 3'), 9);
  assert.strictEqual(run('2 ^ 3 ^ 2'), 512);
  assert.strictEqual(run('-3 ^ 2'), -9);
  assert.strictEqual(run('2 ^ -1'), 0.5);
  assert.strictEqual(run('4 - -2'), 6);
});
test('Kurven, Funktionen, Vergleiche', () => {
  assert.strictEqual(run('[A] * 2 + 1', [3]), 7);
  assert.strictEqual(run('max([A]; [B]) / 2', [3, 8]), 4);
  assert.strictEqual(run('if([A] > 2; 10; 20)', [3]), 10);
  assert.strictEqual(run('abs(-[A])', [5]), 5);
  assert.deepStrictEqual(Array.from(F.compile('[A] + [B] - [A]').refs), ['A', 'B']);
});
test('Fehlermeldungen', () => {
  assert.throws(() => F.compile('[A] *'), /unvollständig/);
  assert.throws(() => F.compile('foo([A])'), /Unbekannte Funktion/);
  assert.throws(() => F.compile('(1 + 2'), /Klammern/);
  assert.throws(() => F.compile('[A'), /\]/);
});
test('Auswertung mit Interpolation', () => {
  const a = { name: 'A', t: Float64Array.of(0, 10, 20), v: Float64Array.of(0, 10, 20), n: 3, dt: 10 };
  const b = { name: 'B', t: Float64Array.of(5, 15), v: Float64Array.of(1, 2), n: 2, dt: 10 };
  const r = F.evaluate({ formula: '[A] + [B]' }, [a, b]);
  assert.deepStrictEqual(Array.from(r.t), [10]);
  assert.deepStrictEqual(Array.from(r.v), [11.5]);
});
