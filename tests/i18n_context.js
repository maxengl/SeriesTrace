// SPDX-License-Identifier: MIT
// Test helper: load the text library (web/lang/de.js + web/js/i18n.js) into a vm context, as the page does.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

module.exports = function withTexts(ctx) {
  ctx.self = ctx;
  if (!ctx.localStorage) ctx.localStorage = { getItem: () => null };
  vm.createContext(ctx);
  for (const f of ['lang/de.js', 'js/i18n.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'web', f), 'utf8'), ctx);
  }
  return ctx;
};
