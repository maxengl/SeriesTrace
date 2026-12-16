// SPDX-License-Identifier: MIT
// Tests: Schutz vor Formel-Injektion beim CSV-Export.  Ausführen:  node --test tests/safety.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { document: { querySelector: () => null, getElementById: () => null, querySelectorAll: () => [], documentElement: {} } };
require('./i18n_context')(ctx);          // text library, as in the page
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'util.js'), 'utf8') + ';this.csvSafeText = csvSafeText;', ctx);

test('Formeln werden als Text unschädlich gemacht', () => {
  for (const s of ['=SUMME(A1:A9)', '+1+1', '-2+3', '@SUM(1)', '\tx', '\rx', '=HYPERLINK("http://x")']) {
    assert.strictEqual(ctx.csvSafeText(s), "'" + s, s);
  }
});
test('normale Namen bleiben unverändert', () => {
  for (const s of ['Druck', 'Temperatur [°C]', '3+2541 ValueY', 'A-B', '']) assert.strictEqual(ctx.csvSafeText(s), s);
});
