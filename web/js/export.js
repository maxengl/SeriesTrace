// SPDX-License-Identifier: MIT
/* SeriesTrace – export: raw values or interval values with a key figure per curve, data quality, export profiles */
'use strict';

const INTERVALS = [
  { id: 'raw', label: T('export.rohwerte') },
  { id: '1m', label: T('export.minute'), size: 6e4 },
  { id: '15m', label: '15 Minuten', size: 9e5 },
  { id: '1h', label: T('export.stunde'), size: 36e5 },
  { id: '1d', label: T('detail.tag'), size: D, cal: true },
  { id: '1w', label: T('detail.woche'), size: 7 * D, cal: true },
  { id: '1M', label: T('export.monat'), size: 28 * D, cal: true },
  { id: '1y', label: T('detail.jahr'), size: 365 * D, cal: true },
];

const AGG = {
  mean: { label: T('detail.mittelwert'), tip: T('export.arithmetischerMittelwertAllerMesswerte') },
  twmean: { label: T('detail.zeitgewMittelwert'), tip: T('export.jederWertZaehltSo') },
  integral: { label: T('export.mengeIntegral'), tip: T('export.flaecheUnterDerKurve') },
  sum: { label: T('export.summeDerWerte'), tip: T('export.einfacheSummeAllerMesswerte') },
  delta: { label: T('export.zaehlerdifferenz'), tip: T('export.zuwachsEinesZaehlersIm') },
  min: { label: T('detail.minimum'), tip: '' }, max: { label: T('detail.maximum'), tip: '' },
  first: { label: T('export.ersterWert'), tip: '' }, last: { label: T('export.letzterWert'), tip: '' },
  runtime: { label: T('export.laufzeitH'), tip: T('export.zeitInDerDer') },
  switches: { label: T('export.schaltspiele'), tip: T('export.anzahlEinschaltvorgaengeWertSteigt') },
  count: { label: T('detail.anzahlWerte'), tip: '' },
};
const ANALOG = new Set(['mean', 'twmean', 'integral', 'sum', 'min', 'max', 'first', 'last']);

/** Determine the unit of the integral: m³/h -> m³, kW -> kW·h */
function integralUnit(unit) {
  const m = /^(.*)\/\s*(h|min|s|d)$/.exec(unit || '');
  if (m) return { unit: m[1].trim(), div: { h: 36e5, min: 6e4, s: 1e3, d: D }[m[2]] };
  return { unit: unit ? unit + '·h' : T('export.wertH'), div: 36e5 };
}

/** Suggest a sensible key figure per curve */
function suggestAgg(c) {
  if (/\/\s*(h|min|s|d)$/.test(c.unit || '')) return 'integral';
  if (!c.v || !c.n) return 'mean';
  const n = Math.min(c.n, 5000);
  let binary = true, down = 0;
  for (let i = 0; i < n; i++) {
    const x = c.v[i];
    if (x !== 0 && x !== 1) binary = false;
    if (i && x < c.v[i - 1]) down++;
  }
  if (binary) return 'runtime';
  const mono = down <= Math.max(1, n * 0.01);          // rising, single resets allowed
  if (mono && c.vmax > c.vmin && /wh|m³|m3|stk|zähler|counter|zaehler|menge|total/i.test((c.unit || '') + ' ' + c.name)) return 'delta';
  return 'mean';
}
function aggOf(c) {
  const saved = S.settings.export && S.settings.export.agg && S.settings.export.agg[c.name];
  return saved || suggestAgg(c);
}

/* ------------------------------------------------------------------ configuration */
function exCfg() {
  const iv = (document.querySelector('input[name=exIv]:checked') || {}).value || 'raw';
  const curves = [...document.querySelectorAll('#exCurves .exrow')].filter((r) => r.querySelector('input').checked)
    .map((r) => ({ id: +r.dataset.id, fn: r.querySelector('select').value }));
  return {
    from: fromInput($('exFrom').value), to: fromInput($('exTo').value), iv, curves,
    dayOff: parseClock($('exDayStart').value), weekStart: +$('exWeekStart').value, yearStart: +$('exYearStart').value,
    xMin: $('exMin').checked, xMax: $('exMax').checked, xCount: $('exCount').checked, xAvail: $('exAvail').checked,
    hint: $('exHint').checked, minAvail: parseNum($('exMinAvail').value) ?? 80, blankLow: $('exBlankLow').checked,
    frozen: (parseNum($('exFrozen').value) ?? 60) * 6e4, thr: parseNum($('exThr').value) ?? 0.5,
    complete: $('exComplete').checked, empty: $('exEmpty').checked,
    delim: $('exDelim').value === '\\t' ? '\t' : $('exDelim').value, dec: $('exDec').value,
    digits: $('exDigits').value, timeFmt: $('exTimeFmt').value, filtered: $('exFiltered').checked,
  };
}

/** Settings (without time range) as a profile object */
function exProfileFromUI() {
  const c = exCfg();
  const agg = {};
  for (const x of c.curves) agg[S.curves[x.id].name] = x.fn;
  return {
    iv: c.iv, dayStart: $('exDayStart').value, weekStart: c.weekStart, yearStart: c.yearStart,
    curves: c.curves.map((x) => S.curves[x.id].name), agg,
    xMin: c.xMin, xMax: c.xMax, xCount: c.xCount, xAvail: c.xAvail, hint: c.hint, minAvail: c.minAvail,
    blankLow: c.blankLow, frozen: c.frozen / 6e4, thr: c.thr, complete: c.complete, empty: c.empty,
    delim: $('exDelim').value, dec: c.dec, digits: c.digits, timeFmt: c.timeFmt, filtered: c.filtered,
  };
}
function applyProfileToUI(p) {
  const set = (id, v) => { if (v !== undefined && v !== null) $(id).value = v; };
  const chk = (id, v) => { if (v !== undefined) $(id).checked = !!v; };
  set('exDayStart', p.dayStart); set('exWeekStart', p.weekStart); set('exYearStart', p.yearStart);
  set('exDelim', p.delim); set('exDec', p.dec); set('exDigits', p.digits); set('exTimeFmt', p.timeFmt);
  set('exMinAvail', p.minAvail); set('exFrozen', p.frozen); set('exThr', p.thr);
  chk('exMin', p.xMin); chk('exMax', p.xMax); chk('exCount', p.xCount); chk('exAvail', p.xAvail);
  chk('exHint', p.hint); chk('exBlankLow', p.blankLow); chk('exComplete', p.complete); chk('exEmpty', p.empty);
  chk('exFiltered', p.filtered);
  if (p.iv) { const r = document.querySelector(`input[name=exIv][value="${p.iv}"]`); if (r) r.checked = true; }
  if (p.curves) {
    for (const row of document.querySelectorAll('#exCurves .exrow')) {
      const c = S.curves[+row.dataset.id];
      row.querySelector('input').checked = p.curves.includes(c.name);
      if (p.agg && p.agg[c.name]) row.querySelector('select').value = p.agg[c.name];
    }
  }
}
function saveExportPrefs() {
  const p = exProfileFromUI();
  S.settings.export = { ...p, agg: { ...(S.settings.export && S.settings.export.agg), ...p.agg } };
  saveSettings();
}

/* ------------------------------------------------------------------ dialog */
function openExport() {
  if (!S.curves.length) { setStatus(T('export.bitteZuerstEinenOrdner')); return; }
  const p = S.settings.export || {};
  if (S.ana.on) setExRange(Math.min(S.ana.a, S.ana.b), Math.max(S.ana.a, S.ana.b));
  else setExRange(S.view.t0, S.view.t1);
  $('exRangeAna').disabled = !S.ana.on;
  $('exFiltRow').hidden = !S.curves.some((c) => c.vf);
  const opts = Object.entries(AGG).map(([k, a]) => `<option value="${k}" title="${esc(a.tip)}">${a.label}</option>`).join('');
  $('exCurves').innerHTML = S.curves.map((c) => `<div class="exrow" data-id="${c.id}">
      <label class="chk"><input type="checkbox" ${c.visible ? 'checked' : ''}><span class="sw" style="background:${c.color}"></span><span class="nm">${esc(c.name)}${c.unit ? ` <span class="muted">[${esc(c.unit)}]</span>` : ''}</span></label>
      <select class="agg">${opts}</select></div>`).join('');
  for (const row of document.querySelectorAll('#exCurves .exrow')) row.querySelector('select').value = aggOf(S.curves[+row.dataset.id]);
  $('exIntervals').innerHTML = INTERVALS.map((iv) =>
    `<label id="lbl_${iv.id}"><input type="radio" name="exIv" value="${iv.id}" ${iv.id === (p.iv || 'raw') ? 'checked' : ''}> ${iv.label}</label>`).join('');
  applyProfileToUI({ ...p, curves: undefined });
  fillProfileSelect();
  $('exMsg').textContent = '';
  $('exportDlg').showModal();
  refreshExport();
}
function setExRange(a, b) {
  $('exFrom').value = toInput(Math.floor(a / 1000) * 1000);
  $('exTo').value = toInput(Math.floor(b / 1000) * 1000);
}

function intervalAvailability(cfg) {
  const cs = cfg.curves.map((x) => S.curves[x.id]);
  const dts = cs.map((c) => c.dt).filter((x) => x > 0);
  const minDt = dts.length ? Math.min(...dts) : 0;
  const span = cfg.from != null && cfg.to != null ? cfg.to + 1000 - cfg.from : 0;
  const res = {};
  for (const iv of INTERVALS) {
    let reason = '';
    if (!cs.length) reason = T('export.keineKurveAusgewaehlt');
    else if (span <= 0) reason = T('export.ungueltigerZeitraum');
    else if (iv.size) {
      if (minDt && iv.size < minDt * 0.99) reason = T('export.feinerAlsDasMessintervall', { p0: fmtInterval(minDt) });
      else if (iv.size > span) reason = T('export.zeitraumKuerzerAlsEin');
      else if (span / iv.size > 3e6) reason = T('export.zuVieleIntervalle');
    }
    res[iv.id] = reason;
  }
  return res;
}

let exPreviewGen = 0;
function refreshExport() {
  const cfg = exCfg();
  const avail = intervalAvailability(cfg);
  let current = cfg.iv;
  for (const iv of INTERVALS) {
    const lbl = $('lbl_' + iv.id), inp = lbl.querySelector('input'), reason = avail[iv.id];
    inp.disabled = !!reason;
    lbl.classList.toggle('dis', !!reason);
    lbl.dataset.tip = reason ? T('export.nichtMoeglich', { label: iv.label, reason }) : `${iv.label}|${iv.id === 'raw' ? T('export.alleMesswerteUnveraendertEine') : T('export.einWertJeIntervall')}`;
    if (reason && current === iv.id) { inp.checked = false; current = null; }
  }
  if (!current) {
    const first = INTERVALS.find((iv) => !avail[iv.id]);
    if (first) $('lbl_' + first.id).querySelector('input').checked = true;
  }
  const c2 = exCfg();
  const iv = INTERVALS.find((x) => x.id === c2.iv);
  const raw = c2.iv === 'raw';
  $('exCalOpts').hidden = !(iv && iv.cal);
  $('rowWeek').hidden = c2.iv !== '1w';
  $('rowYear').hidden = c2.iv !== '1y';
  $('exAggOpts').classList.toggle('dis', raw);
  $('exCurves').classList.toggle('raw', raw);
  const needThr = c2.curves.some((x) => x.fn === 'runtime' || x.fn === 'switches');
  $('exThrRow').hidden = raw || !needThr;
  refreshExportPreview(c2);
}
/** Preview of the first rows (work-file curves: only the beginning of the range is fetched) */
async function refreshExportPreview(c2) {
  const my = ++exPreviewGen;
  try {
    const res = await Lazy.exclusive(async () => {
      if (Lazy.any() && c2.from != null && c2.to != null) {
        const iv = INTERVALS.find((x) => x.id === c2.iv);
        const len = iv && iv.ms ? iv.ms * 11 : 36e5;
        await Lazy.prepare(c2.curves.map((x) => S.curves[x.id]), c2.from, Math.min(c2.to, c2.from + len));
      }
      return my === exPreviewGen ? buildExport(c2, 10) : null;
    });
    if (!res) return;
    $('exPreview').textContent = res.text + (res.more ? '\n…' : '');
    $('exInfo').textContent = res.info;
    $('exMsg').textContent = res.warn || '';
    $('exGo').disabled = !res.ok;
  } catch (e) {
    $('exPreview').textContent = ''; $('exMsg').textContent = e.message; $('exGo').disabled = true;
  }
}

/* ------------------------------------------------------------------ intervals */
function bucketFns(cfg) {
  const iv = INTERVALS.find((x) => x.id === cfg.iv);
  const off = iv.cal ? cfg.dayOff : 0;
  if (!iv.cal) return { floor: (t) => Math.floor(t / iv.size) * iv.size, next: (s) => s + iv.size };
  if (iv.id === '1d') return { floor: (t) => Math.floor((t - off) / D) * D + off, next: (s) => s + D };
  if (iv.id === '1w') {
    return {
      floor: (t) => {
        const day = Math.floor((t - off) / D);
        const wd = (((day + 4) % 7) + 7) % 7;
        return (day - ((wd - cfg.weekStart + 7) % 7)) * D + off;
      },
      next: (s) => s + 7 * D,
    };
  }
  if (iv.id === '1M') {
    return {
      floor: (t) => { const d = new Date(t - off); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) + off; },
      next: (s) => { const d = new Date(s - off); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) + off; },
    };
  }
  return {
    floor: (t) => {
      const d = new Date(t - off); let y = d.getUTCFullYear();
      if (d.getUTCMonth() < cfg.yearStart) y--;
      return Date.UTC(y, cfg.yearStart, 1) + off;
    },
    next: (s) => { const d = new Date(s - off); return Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), 1) + off; },
  };
}

/** Calculate the key figures of a curve per interval */
function aggregateCurve(c, vals, starts, ends, from, toEx, cfg, fn) {
  const nb = starts.length, t = c.t, n = c.n;
  const A = {
    cnt: new Uint32Array(nb), sum: new Float64Array(nb), mn: new Float64Array(nb).fill(Infinity), mx: new Float64Array(nb).fill(-Infinity),
    first: new Float64Array(nb).fill(NaN), last: new Float64Array(nb).fill(NaN), cover: new Float64Array(nb), integ: new Float64Array(nb),
    run: new Float64Array(nb), sw: new Uint32Array(nb), delta: new Float64Array(nb), frozen: new Uint8Array(nb),
  };
  if (!n) return A;
  const lo = Math.max(from, starts[0]), hi = Math.min(toEx, ends[nb - 1]);
  const gap = c.dt ? c.dt * 10 : Infinity, hold = c.dt || 0;
  const bOf = (x, b) => { while (b < nb && x >= ends[b]) b++; return b; };

  // point-based key figures
  let b = 0;
  const i0 = lb(t, lo), i1 = lb(t, hi);
  for (let i = i0; i < i1; i++) {
    const x = t[i];
    b = bOf(x, b);
    if (b >= nb) break;
    if (x < starts[b]) continue;
    const v = vals[i];
    A.cnt[b]++; A.sum[b] += v;
    if (v < A.mn[b]) A.mn[b] = v;
    if (v > A.mx[b]) A.mx[b] = v;
    if (A.first[b] !== A.first[b]) A.first[b] = v;
    A.last[b] = v;
    if (i > 0 && t[i] - t[i - 1] <= gap) {
      const p = vals[i - 1];
      if (fn === 'delta') A.delta[b] += v >= p ? v - p : v;          // reset -> the new value counts from 0
      if (fn === 'switches' && p <= cfg.thr && v > cfg.thr) A.sw[b]++;
    }
  }

  // time-based key figures: every value is valid until the next one (up to the gap limit)
  b = 0;
  for (let i = Math.max(0, i0 - 1); i < i1; i++) {
    let s = t[i], e = i + 1 < n ? t[i + 1] : t[i] + hold;
    if (e - s > gap) e = s + hold;
    s = Math.max(s, lo); e = Math.min(e, hi);
    if (e <= s) continue;
    const v = vals[i];
    while (b < nb && ends[b] <= s) b++;
    for (let k = b; k < nb && starts[k] < e; k++) {
      const len = Math.min(e, ends[k]) - Math.max(s, starts[k]);
      if (len <= 0) continue;
      A.cover[k] += len; A.integ[k] += v * len;
      if (v > cfg.thr) A.run[k] += len;
    }
  }

  // frozen values (only meaningful for analogue values)
  if (ANALOG.has(fn) && cfg.frozen > 0) {
    let rs = Math.max(0, i0 - 1);
    // runs are measured over their whole length, also before and after the range (as far as values are loaded):
    // a range calculated in parts then gives the same result as in one piece
    while (rs > 0 && vals[rs - 1] === vals[rs] && t[rs] - t[rs - 1] <= gap) rs--;
    for (let i = rs + 1; i <= i1 && i <= n; i++) {
      if (i < n && i < i1 && vals[i] === vals[rs] && t[i] - t[i - 1] <= gap) continue;
      let j = i;
      if (i === i1) while (j < n && vals[j] === vals[rs] && t[j] - t[j - 1] <= gap) j++;   // run goes on after the range
      const tEnd = j < n && t[j] - t[j - 1] <= gap ? t[j] : t[j - 1];    // at a gap the run ends at the last value
      if (tEnd - t[rs] >= cfg.frozen) {
        for (let k = Math.max(0, ub(starts, t[rs]) - 1); k < nb && starts[k] < tEnd; k++) if (ends[k] > t[rs]) A.frozen[k] = 1;
      }
      rs = i;
    }
  }
  return A;
}

function aggValue(A, k, fn, c) {
  const n = A.cnt[k];
  switch (fn) {
    case 'mean': return n ? A.sum[k] / n : null;
    case 'twmean': return A.cover[k] ? A.integ[k] / A.cover[k] : null;
    case 'integral': return A.cover[k] ? A.integ[k] / integralUnit(c.unit).div : null;
    case 'sum': return n ? A.sum[k] : null;
    case 'delta': return n ? A.delta[k] : null;
    case 'min': return n ? A.mn[k] : null;
    case 'max': return n ? A.mx[k] : null;
    case 'first': return n ? A.first[k] : null;
    case 'last': return n ? A.last[k] : null;
    case 'runtime': return A.cover[k] ? A.run[k] / 36e5 : null;
    case 'switches': return n ? A.sw[k] : null;
    case 'count': return n;
    default: return null;
  }
}
function aggUnit(c, fn) {
  if (fn === 'integral') return integralUnit(c.unit).unit;
  if (fn === 'runtime') return 'h';
  if (fn === 'switches' || fn === 'count') return '';
  return c.unit || '';
}

/**
 * Calculate the table (for CSV and PDF report).
 * Result: { ok, header:[{text, unit}], rows:[{s, e, cells:[...], hint}], raw, warn, info, nb }
 */
function computeTable(cfg, limit = 0) {
  const cs = cfg.curves.map((x) => ({ c: Lazy.pick(S.curves[x.id]), fn: x.fn })).filter((x) => x.c && x.c.t);   // work file: original values (Lazy.prepare)
  if (!cs.length) return { ok: false, warn: T('export.bitteMindestensEineKurve') };
  if (cs.some(({ c }) => Lazy.isBig(c))) return { ok: false, warn: T('big.tableTooLarge') };   // see tableChunks()
  if (cfg.from == null || cfg.to == null || cfg.to < cfg.from) return { ok: false, warn: T('export.bitteGueltigenZeitraumAngeben') };
  const from = cfg.from, toEx = cfg.to + 1000;
  const valsOf = (c) => (cfg.filtered && c.vf ? c.vf : c.v);
  const fname = (c) => c.name + (cfg.filtered && c.vf ? T('export.filteredSuffix') : '');

  if (cfg.iv === 'raw') {
    const header = [{ text: T('export.zeitstempel'), unit: '' }, ...cs.map(({ c }) => ({ text: fname(c), unit: c.unit || '' }))];
    const idx = cs.map(({ c }) => lb(c.t, from)), end = cs.map(({ c }) => lb(c.t, toEx));
    const est = Math.max(...cs.map((x, j) => end[j] - idx[j]));
    const rows = [];
    let more = false;
    for (;;) {
      let tm = Infinity;
      for (let j = 0; j < cs.length; j++) if (idx[j] < end[j] && cs[j].c.t[idx[j]] < tm) tm = cs[j].c.t[idx[j]];
      if (tm === Infinity) break;
      if (limit && rows.length >= limit) { more = true; break; }
      const cells = [];
      for (let j = 0; j < cs.length; j++) {
        const c = cs[j].c;
        if (idx[j] < end[j] && c.t[idx[j]] === tm) { cells.push(valsOf(c)[idx[j]]); idx[j]++; } else cells.push(null);
      }
      rows.push({ s: tm, cells });
    }
    return { ok: rows.length > 0, raw: true, header, rows, more, est,
      info: T('export.rohwerteKurveNMind', { p0: cs.length, p1: est.toLocaleString(LOCALE) }),
      warn: rows.length ? '' : T('export.imGewaehltenZeitraumLiegen') };
  }

  const B = bucketFns(cfg);
  const starts = [], ends = [];
  let s = B.floor(from);
  if (cfg.complete && s < from) s = B.next(s);
  while (s < toEx && starts.length < 3e6) {
    const e = B.next(s);
    if (cfg.complete && e > toEx) break;
    starts.push(s); ends.push(e); s = e;
  }
  const nb = starts.length;
  if (!nb) return { ok: false, warn: T('export.imZeitraumLiegtKein') };

  const header = [{ text: T('export.beginn'), unit: '' }, { text: T('export.ende'), unit: '' }];
  const cols = [];
  for (const { c, fn } of cs) {
    header.push({ text: `${fname(c)} – ${AGG[fn].label.replace(/ \[h\]$/, '')}`, unit: aggUnit(c, fn), fn });
    cols.push({ c, fn, kind: 'main' });
    if (cfg.xMin && fn !== 'min') { header.push({ text: T('export.minimum', { p0: fname(c) }), unit: c.unit || '' }); cols.push({ c, fn: 'min', kind: 'x' }); }
    if (cfg.xMax && fn !== 'max') { header.push({ text: T('export.maximum', { p0: fname(c) }), unit: c.unit || '' }); cols.push({ c, fn: 'max', kind: 'x' }); }
    if (cfg.xCount && fn !== 'count') { header.push({ text: T('export.anzahl', { p0: fname(c) }), unit: '' }); cols.push({ c, fn: 'count', kind: 'x' }); }
    if (cfg.xAvail) { header.push({ text: T('export.verfuegbarkeit', { p0: fname(c) }), unit: '%' }); cols.push({ c, fn: 'avail', kind: 'avail' }); }
  }
  if (cfg.hint) header.push({ text: T('export.datenqualitaet'), unit: '' });

  const aggs = new Map();
  for (const { c, fn } of cs) aggs.set(c.id, aggregateCurve(c, valsOf(c), starts, ends, from, toEx, cfg, fn));

  const rows = [];
  let more = false, lowCnt = 0;
  for (let k = 0; k < nb; k++) {
    const dur = Math.min(ends[k], toEx) - Math.max(starts[k], from);
    const availOf = (c) => Math.min(100, aggs.get(c.id).cover[k] / dur * 100);
    if (!cfg.empty && cs.every(({ c }) => aggs.get(c.id).cnt[k] === 0)) continue;
    if (limit && rows.length >= limit) { more = true; break; }
    const cells = [], hints = [];
    for (const { c, fn, kind } of cols) {
      const A = aggs.get(c.id), av = availOf(c);
      if (kind === 'avail') { cells.push(av); continue; }
      const low = av < cfg.minAvail;
      cells.push(low && cfg.blankLow && kind === 'main' ? null : aggValue(A, k, fn, c));
    }
    if (cfg.hint) {
      for (const { c, fn } of cs) {
        const A = aggs.get(c.id), av = availOf(c);
        if (A.cnt[k] === 0) hints.push(T('export.keineDaten', { name: c.name }));
        else if (av < cfg.minAvail) hints.push(T('export.daten', { name: c.name, p1: Math.round(av) }));
        if (A.frozen[k] && ANALOG.has(fn)) hints.push(T('export.wertEingefroren', { name: c.name }));
      }
      if (hints.length) lowCnt++;
    }
    rows.push({ s: starts[k], e: ends[k], cells, hint: hints.join('; ') || (cfg.hint ? 'OK' : '') });
  }
  return { ok: rows.length > 0, raw: false, header, rows, more, nb,
    info: T('export.intervallEKurveN', { p0: INTERVALS.find((x) => x.id === cfg.iv).label, p1: nb.toLocaleString(LOCALE), p2: cs.length })
      + (cfg.hint && lowCnt ? T('export.mitQualitaetshinweis', { lowCnt }) : ''),
    warn: rows.length ? '' : T('export.keineDatenInDen') };
}

/** Format a number for output */
function fmtOut(v, cfg, raw) {
  if (v == null || !isFinite(v)) return '';
  let s;
  if (cfg.digits === 'auto' || raw) s = String(raw ? v : +v.toPrecision(10));
  else s = Number.isInteger(v) ? String(v) : v.toFixed(+cfg.digits);
  return cfg.dec === ',' ? s.replace('.', ',') : s;
}

function buildExport(cfg, limit = 0) {
  const tbl = computeTable(cfg, limit);
  if (!tbl.ok) return { ok: false, text: '', info: tbl.info || '', warn: tbl.warn };
  return { ok: true, text: tableLines(tbl, cfg, true).join('\r\n'), more: tbl.more, rows: tbl.rows.length, info: tbl.info, warn: tbl.warn };
}

/** CSV lines of a table (with or without the header line); hasMs: write milliseconds (null = if any row has some) */
function tableLines(tbl, cfg, header, hasMs = null) {
  const d = cfg.delim;
  const fmtT = cfg.timeFmt === 'iso' ? fmtISO : (t, ms) => fmtDT(t, ms);
  const q = (h) => { h = csvSafeText(h); return h.includes(d) || h.includes('"') || /[\r\n]/.test(h) ? '"' + h.replace(/"/g, '""') + '"' : h; };
  const lines = header ? [tbl.header.map((h) => q(h.text + (h.unit ? ` [${h.unit}]` : ''))).join(d)] : [];
  if (hasMs == null) hasMs = tbl.raw && tbl.rows.some((r) => r.s % 1000 !== 0);
  for (const r of tbl.rows) {
    const cells = tbl.raw ? [fmtT(r.s, hasMs)] : [fmtT(r.s, false), fmtT(r.e - 1000, false)];
    for (const v of r.cells) cells.push(fmtOut(v, cfg, tbl.raw));
    if (!tbl.raw && cfg.hint) cells.push(q(r.hint));
    lines.push(cells.join(d));
  }
  return lines;
}

/* ------------------------------------------------------------------ large ranges (work file) */
/** Values fetched around a range: the previous value (time-weighted figures, up to the gap limit) and frozen
    values that began before or go on after the range */
function exportPad(cfg, curves) {
  return Math.max(0, cfg.frozen || 0, ...curves.map((c) => (c && c.dt ? c.dt * 10 : 0)));
}

/** Does the export range hold more values of a work-file curve than the window may load at once? */
async function needsChunks(cfg) {
  for (const x of cfg.curves) {
    const c = S.curves[x.id];
    if (!c || !c.lazy) continue;
    const pad = exportPad(cfg, [c]);
    const k = await Big.count(c, cfg.from - pad, cfg.to + 1000 + pad);
    if (k.i1 - k.i0 > k.limit) return true;
  }
  return false;
}

/**
 * Calculate the table of a large range part by part (async generator, one table per part).
 * Every part holds at most about one block of values per curve; for interval tables the parts end on interval
 * boundaries, so every interval is calculated from all of its values and the parts simply follow each other.
 * Each part is fetched with the gap limit before its start, so time-weighted figures see the previous value.
 */
async function* tableChunks(cfg, progress = null) {
  const curves = cfg.curves.map((x) => S.curves[x.id]).filter(Boolean);
  const toEx = cfg.to + 1000, len = Math.max(1, toEx - cfg.from);
  let rate = 0, block = 4e6;
  for (const c of curves) {
    if (!c.lazy) { rate = Math.max(rate, (ub(c.t, toEx) - lb(c.t, cfg.from)) / len); continue; }
    const k = await Big.count(c, cfg.from, toEx);
    rate = Math.max(rate, (k.i1 - k.i0) / len); block = k.block;
  }
  // raw values become one row each, so raw parts are kept smaller
  const span = Math.max(1000, Math.floor((cfg.iv === 'raw' ? block / 4 : block) / Math.max(rate, 1e-12)));
  const edges = [cfg.from];
  if (cfg.iv === 'raw') for (let s = cfg.from + span; s < toEx; s += span) edges.push(s);
  else {
    const B = bucketFns(cfg);
    for (let s = B.floor(cfg.from), last = cfg.from; s < toEx;) {
      const e = B.next(s);
      if (e - last >= span && e < toEx) { edges.push(e); last = e; }
      s = e;
    }
  }
  edges.push(toEx);
  const pad = exportPad(cfg, curves);
  for (let k = 0; k + 1 < edges.length; k++) {
    Lazy.release();                                 // keep only one part in memory
    try { await Lazy.prepare(curves, edges[k] - pad, edges[k + 1] + pad); } catch (err) {
      // one interval alone holds more values than can be loaded at once (e.g. a year of second values)
      if (err.tooMany) throw new Error(T('big.intervalTooLarge', { count: (err.count / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) }));
      throw err;
    }
    if (progress) progress(k, edges.length - 1);
    yield computeTable({ ...cfg, from: edges[k], to: edges[k + 1] - 1000 });
  }
  Lazy.release();
}

/* ------------------------------------------------------------------ progress inside the export dialog */
/* The file is created with a progress bar in the dialog itself (not a ring behind it). "Cancel" stops a running
   export instead of closing the dialog. Only when the file is complete does the save dialog open. */
const EX = { running: false, stop: false };
const exProg = {
  start(text, determinate = false) {
    $('exProg').hidden = false;
    $('exProg').classList.toggle('run', !determinate);
    $('exProg').querySelector('i').style.width = determinate ? '0%' : '';
    $('exProgTxt').textContent = text;
  },
  set(p, text) {
    $('exProg').classList.remove('run');
    $('exProg').querySelector('i').style.width = clamp(p, 0, 100) + '%';
    if (text != null) $('exProgTxt').textContent = text;
  },
  stop() { $('exProg').hidden = true; },
};
$('exCancel').addEventListener('click', (e) => {
  if (!EX.running) return;                          // nothing running: the button closes the dialog as usual
  e.preventDefault();
  EX.stop = true;
  $('exProgTxt').textContent = T('busy.wirdAbgebrochen');
});
$('exportDlg').addEventListener('cancel', (e) => {   // Esc while running: stop, keep the dialog open
  if (!EX.running) return;
  e.preventDefault();
  EX.stop = true;
});

/** Export of a large range: the parts go to a temporary file in the work folder (the whole text never exists in
    the window); at the end the save dialog asks where it goes, and the file is moved there. */
async function exportChunked(cfg, filename) {
  let id = null, rows = 0, hasMs = null, header = true;
  const blobParts = [];                             // fallback without the server's temporary file: download
  try { id = (await api('/api/export_part', { op: 'start' })).id; } catch (e) { id = null; }
  const discard = () => (id ? api('/api/export_part', { op: 'discard', id }).catch(() => {}) : null);
  try {
    for await (const tbl of tableChunks(cfg, (k, n) => exProg.set(k / n * 100, T('big.exportPart', { k: k + 1, n })))) {
      if (EX.stop) { await discard(); return { cancelled: true }; }
      if (!tbl.ok) continue;                        // part without data (or without a whole interval)
      if (hasMs == null) hasMs = tbl.raw && tbl.rows.some((r) => r.s % 1000 !== 0);
      const text = tableLines(tbl, cfg, header, hasMs).join('\r\n') + '\r\n';
      header = false; rows += tbl.rows.length;
      if (id) await api('/api/export_part', { op: 'append', id, content: text });
      else blobParts.push((blobParts.length ? '' : '﻿') + text);
    }
  } catch (err) { await discard(); throw err; }
  if (EX.stop) { await discard(); return { cancelled: true }; }
  if (!rows) { await discard(); return { rows: 0 }; }
  if (!id) return { path: null, rows, blobParts };
  exProg.set(100, T('export.chooseTarget'));
  const r = await api('/api/export_part', { op: 'finish', id, filename, initialDir: S.settings.exportDir || null });
  if (!r.path) return { cancelled: true };
  return { path: r.path, rows };
}

function exportFilename(cfg) {
  const iv = INTERVALS.find((x) => x.id === cfg.iv);
  const stamp = (t) => toInput(t).replace(/[-:]/g, '').replace('T', '_').slice(0, 13);
  return `SeriesTrace_${iv.label.replace(/\s+/g, '')}_${stamp(cfg.from)}-${stamp(cfg.to)}.csv`;
}
function exportSaved(path, rows) {
  S.settings.exportDir = path.replace(/[\\/][^\\/]*$/, '');
  saveSettings();
  toast(T('export.exportGespeichert', { path }), T('export.zeilen', { p0: rows.toLocaleString(LOCALE) }));
}
function exportDownload(parts, filename, rows) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts, { type: 'text/csv;charset=utf-8' })); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(T('export.exportAlsDownloadGespeichert'), T('export.zeilen', { p0: rows.toLocaleString(LOCALE) }));
}

async function doExport() {
  if (EX.running) return;
  const cfg = exCfg();
  saveExportPrefs();
  EX.running = true; EX.stop = false;
  $('exGo').disabled = true;
  $('exMsg').textContent = '';
  setStatus(T('export.erzeugeExport'));
  exProg.start(T('export.werteWerdenBerechnet'));
  const filename = exportFilename(cfg);
  await new Promise((r) => setTimeout(r, 30));      // let the progress bar appear first
  try {
    // larger than the window may hold: part by part. Also when the full load is refused after all (tooMany below).
    const runChunked = async () => {
      exProg.start(T('big.exportPart', { k: 1, n: '…' }), true);
      let res;
      try { res = await Lazy.exclusive(() => exportChunked(cfg, filename)); } catch (err) {
        $('exMsg').textContent = err.message; return;
      }
      if (res.cancelled) { setStatus(T('export.exportAbgebrochen')); return; }
      if (!res.rows) { $('exMsg').textContent = T('export.keineDatenInDen'); return; }
      if (res.path) exportSaved(res.path, res.rows);
      else exportDownload(res.blobParts, filename, res.rows);
      $('exportDlg').close();
    };
    if (Lazy.any() && await needsChunks(cfg)) return await runChunked();
    let res;
    try {
      res = await Lazy.exclusive(async () => {
        // work file: fetch the original values of the export range first
        const cs = cfg.curves.map((x) => S.curves[x.id]), pad = exportPad(cfg, cs);
        if (Lazy.any()) await Lazy.prepare(cs, cfg.from - pad, cfg.to + 1000 + pad);
        return buildExport(cfg, 0);
      });
    } catch (err) {
      if (!err.tooMany) throw err;
      return await runChunked();                   // too large to load at once: write it in parts instead
    }
    if (EX.stop) { setStatus(T('export.exportAbgebrochen')); return; }
    if (!res.ok) { $('exMsg').textContent = res.warn; return; }
    exProg.set(100, T('export.chooseTarget'));
    try {
      const r = await api('/api/save', { filename, content: res.text, kind: 'csv', initialDir: S.settings.exportDir || null });
      if (!r.path) { setStatus(T('export.exportAbgebrochen')); return; }
      exportSaved(r.path, res.rows);
    } catch (e) {
      exportDownload(['﻿' + res.text], filename, res.rows);
    }
    $('exportDlg').close();
  } finally {
    EX.running = false;
    exProg.stop();
    $('exGo').disabled = false;
  }
}

/* ------------------------------------------------------------------ export profiles */
function fillProfileSelect() {
  const profs = S.settings.exportProfiles || {};
  const names = Object.keys(profs).sort((a, b) => a.localeCompare(b, 'de'));
  $('exProfile').innerHTML = T('export.profilWaehlen') + names.map((n) => `<option>${esc(n)}</option>`).join('');
  $('exProfDel').disabled = true;
}
$('exProfile').onchange = () => {
  const n = $('exProfile').value;
  $('exProfDel').disabled = !n;
  if (!n) return;
  applyProfileToUI(S.settings.exportProfiles[n]);
  $('exProfName').value = n;
  refreshExport();
  toast(T('export.profilGeladen', { n }));
};
$('exProfSave').onclick = () => {
  const n = $('exProfName').value.trim();
  if (!n) { $('exProfName').focus(); $('exMsg').textContent = T('export.bitteEinenNamenFuer'); return; }
  S.settings.exportProfiles = S.settings.exportProfiles || {};
  S.settings.exportProfiles[n] = exProfileFromUI();
  saveSettings();
  fillProfileSelect();
  $('exProfile').value = n; $('exProfDel').disabled = false;
  toast(T('export.profilGespeichert', { n }));
};
$('exProfDel').onclick = () => {
  const n = $('exProfile').value;
  if (!n) return;
  delete S.settings.exportProfiles[n];
  saveSettings(); fillProfileSelect();
  toast(T('export.profilGeloescht', { n }));
};

/* ------------------------------------------------------------------ events */
const exDlg = $('exportDlg');
exDlg.addEventListener('change', (e) => { if (!['exGo', 'exProfile', 'exProfName'].includes(e.target.id)) refreshExport(); });
$('exRangeAll').onclick = () => { setExRange(S.full.t0, S.full.t1); refreshExport(); };
$('exRangeView').onclick = () => { setExRange(S.view.t0, S.view.t1); refreshExport(); };
$('exRangeAna').onclick = () => { setExRange(Math.min(S.ana.a, S.ana.b), Math.max(S.ana.a, S.ana.b)); refreshExport(); };
const setAllCurves = (fn) => { exDlg.querySelectorAll('#exCurves .exrow').forEach((r) => { r.querySelector('input').checked = fn(S.curves[+r.dataset.id]); }); refreshExport(); };
$('exCurAll').onclick = () => setAllCurves(() => true);
$('exCurNone').onclick = () => setAllCurves(() => false);
$('exCurVis').onclick = () => setAllCurves((c) => c.visible);
$('exGo').onclick = doExport;
$('exYearStart').innerHTML = [T('export.januar'), T('export.februar'), T('export.maerz'), T('export.april'), T('export.mai'), T('export.juni'), T('export.juli'), T('export.august'), T('export.september'), T('export.oktober'), T('export.november'), T('export.dezember')]
  .map((m, i) => `<option value="${i}">${m}</option>`).join('');
