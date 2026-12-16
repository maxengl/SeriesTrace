// SPDX-License-Identifier: MIT
/* SeriesTrace – text library (translations).
 *
 * All user-visible texts live in web/lang/<language>.js as  LANG.<code> = { key: 'text', … }.
 * Code refers to them by key only:
 *   T('key')                       → text
 *   T('key', { n: 5 })             → text with {n} replaced
 * HTML refers to them with attributes; I18N.apply() fills them in at start:
 *   data-i18n="key"               → element text
 *   data-i18n-html="key"          → element HTML (only for texts with markup such as <b>)
 *   data-i18n-tip / -title / -ph / -label → data-tip / title / placeholder / aria-label
 * A missing key falls back to German, then to the key itself (so gaps are visible, never empty).
 * To add a language: copy lang/de.js to lang/<code>.js, translate the values and add a <script> tag.
 */
'use strict';

const LANG = self.LANG || (self.LANG = {});     // self: window or worker
let LOCALE = 'de-DE';

const I18N = (() => {
  let cur = 'de';
  const LOCALES = { de: 'de-DE', en: 'en-GB' };

  function text(key) {
    const p = LANG[cur], d = LANG.de;
    if (p && key in p) return p[key];
    if (d && key in d) return d[key];
    return key;
  }

  function T(key, params) {
    let s = text(key);
    if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] != null ? params[k] : m));
    return s;
  }

  const ATTRS = [['data-i18n-tip', 'data-tip'], ['data-i18n-title', 'title'], ['data-i18n-ph', 'placeholder'],
    ['data-i18n-label', 'aria-label']];
  function apply(root = typeof document !== 'undefined' ? document : null) {
    if (!root) return;                             // worker: no page
    for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = T(el.dataset.i18n);
    for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = T(el.dataset.i18nHtml);
    for (const [src, dst] of ATTRS) {
      for (const el of root.querySelectorAll(`[${src}]`)) el.setAttribute(dst, T(el.getAttribute(src)));
    }
    if (root === document) document.documentElement.lang = cur;
  }

  function setLanguage(code) {
    cur = LANG[code] ? code : 'de';
    LOCALE = LOCALES[cur] || 'de-DE';
    apply();
  }

  return { T, apply, setLanguage, languages: () => Object.keys(LANG), get current() { return cur; } };
})();
const T = I18N.T;
if (typeof document !== 'undefined') {
  // language chosen in the settings (kept in the browser profile so it is known before any script runs)
  let lang = null;
  try { lang = localStorage.getItem('st-lang'); } catch (e) { /* storage unavailable */ }
  if (lang && LANG[lang]) I18N.setLanguage(lang); else I18N.apply();   // fill in all texts of the page
}
