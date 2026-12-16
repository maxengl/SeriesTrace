// SPDX-License-Identifier: MIT
/* SeriesTrace – helper functions (formatting, search, API)
 *
 * Time values are "naive" local time in ms since 1970 (without time zone / daylight saving).
 * That is why the UTC functions of Date are used throughout.
 */
'use strict';

const $ = (id) => document.getElementById(id);
const D = 86400000;
const pad = (n, w = 2) => String(n).padStart(w, '0');
const MONTHS = [T('util.jan'), T('util.feb'), T('util.maer'), T('util.apr'), T('export.mai'), T('util.jun'), T('util.jul'), T('util.aug'), T('util.sep'), T('util.okt'), T('util.nov'), T('util.dez')];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function fmtDate(t) {
  const d = new Date(t);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}
function fmtClock(t, ms) {
  const d = new Date(t);
  let s = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  if (ms) s += ',' + pad(d.getUTCMilliseconds(), 3);
  return s;
}
function fmtDT(t, ms) { return fmtDate(t) + ' ' + fmtClock(t, ms ?? (t % 1000 !== 0)); }
function fmtISO(t, ms) {
  const d = new Date(t);
  let s = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  if (ms) s += '.' + pad(d.getUTCMilliseconds(), 3);
  return s;
}
function fmtDur(ms) {
  if (!isFinite(ms)) return '';
  const neg = ms < 0; ms = Math.abs(ms);
  const d = Math.floor(ms / D), h = Math.floor(ms % D / 36e5), m = Math.floor(ms % 36e5 / 6e4);
  const s = Math.floor(ms % 6e4 / 1e3), f = Math.round(ms % 1e3);
  let out;
  if (d) out = T('util.tHMin', { d, h, p2: pad(m) });
  else if (h) out = `${h} h ${pad(m)} min ${pad(s)} s`;
  else if (m) out = `${m} min ${pad(s)} s`;
  else out = `${s}${f ? ',' + pad(f, 3) : ''} s`;
  return (neg ? '−' : '') + out;
}
function fmtInterval(ms) {
  if (!ms) return '–';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 6e4) return `${+(ms / 1e3).toFixed(1)} s`.replace('.', ',');
  if (ms < 36e5) return `${+(ms / 6e4).toFixed(1)} min`.replace('.', ',');
  if (ms < D) return `${+(ms / 36e5).toFixed(1)} h`.replace('.', ',');
  return `${+(ms / D).toFixed(1)} T`.replace('.', ',');
}
function toInput(t) {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
function fromInput(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(s || '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null;
}
function parseClock(s) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s || '');
  return m ? (+m[1] * 3600 + +m[2] * 60 + +(m[3] || 0)) * 1000 : 0;
}
/* decimal places (settings): null = automatic (by size of the value), otherwise a fixed number 0–6 */
let DECIMALS = null;
function setDecimals(d) { DECIMALS = d === '' || d == null || d === 'auto' || !isFinite(+d) ? null : Math.max(0, Math.min(6, Math.round(+d))); }
const autoDec = (v) => { const a = Math.abs(v); return a === 0 ? 0 : Math.max(0, Math.min(6, 4 - Math.floor(Math.log10(a)))); };
/** Display a measured value – with the configured number of decimals; extra = additional digits for calculated values */
function fmtNum(v, grouping = false, extra = 0) {
  if (v == null || !isFinite(v)) return '–';
  if (DECIMALS == null) return v.toLocaleString(LOCALE, { maximumFractionDigits: Math.min(8, autoDec(v) + extra), useGrouping: grouping });
  const d = Math.min(8, DECIMALS + extra);
  return v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: grouping });
}
/** Calculated quantities (mean, spread, integral …): one decimal place more than measured values */
const fmtCalc = (v, grouping = false) => fmtNum(v, grouping, 1);
/** Axis labels: always automatic so that scales stay short and readable */
function fmtTick(v) {
  if (v == null || !isFinite(v)) return '–';
  return v.toLocaleString(LOCALE, { maximumFractionDigits: autoDec(v), useGrouping: false });
}
/** Number from an input field (comma or point) */
function parseNum(s) {
  if (s == null) return null;
  s = String(s).trim().replace(',', '.');
  if (s === '') return null;
  const x = Number(s);
  return isFinite(x) ? x : null;
}
function lb(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function ub(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; }

function niceStep(range, count) {
  const raw = range / Math.max(1, count);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}

/** Session key of the app window – must be sent with every request to the local API */
const ST_TOKEN = (document.querySelector('meta[name="st-token"]') || {}).content || '';
const authHeaders = (h = {}) => ({ ...h, 'X-SeriesTrace-Token': ST_TOKEN });
async function api(path, body) {
  const opt = body === undefined ? { headers: authHeaders() }
    : { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) };
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
/** Make text safe for CSV/Excel: cells starting with = + - @ (or tab/CR) would be executed by Excel as a formula
 *  (CSV / formula injection). Such texts get a leading apostrophe – Excel then shows them as text. */
function csvSafeText(s) {
  s = String(s ?? '');
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}
function setStatus(msg) { $('status').textContent = msg; }

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** Hex colour with opacity */
function rgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Duration from number + unit (s, min, h, d) */
const UNIT_MS = { s: 1e3, min: 6e4, h: 36e5, d: D };
function durFrom(num, unit) { const x = parseNum(num); return x == null ? null : x * (UNIT_MS[unit] || 1e3); }
function durTo(ms) {
  if (!ms) return { num: '', unit: 'min' };
  for (const u of ['d', 'h', 'min', 's']) if (ms % UNIT_MS[u] === 0) return { num: String(ms / UNIT_MS[u]), unit: u };
  return { num: String(ms / 1e3).replace('.', ','), unit: 's' };
}
