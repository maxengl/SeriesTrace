// SPDX-License-Identifier: MIT
/* SeriesTrace – Export: Rohwerte oder Intervallwerte mit Kennzahl je Kurve, Datenqualität, Exportprofile */
'use strict';

const INTERVALS = [
  { id: 'raw', label: 'Rohwerte' },
  { id: '1m', label: 'Minute', size: 6e4 },
  { id: '15m', label: '15 Minuten', size: 9e5 },
  { id: '1h', label: 'Stunde', size: 36e5 },
  { id: '1d', label: 'Tag', size: D, cal: true },
  { id: '1w', label: 'Woche', size: 7 * D, cal: true },
  { id: '1M', label: 'Monat', size: 28 * D, cal: true },
  { id: '1y', label: 'Jahr', size: 365 * D, cal: true },
];

const AGG = {
  mean: { label: 'Mittelwert', tip: 'Arithmetischer Mittelwert aller Messwerte im Intervall' },
  twmean: { label: 'Zeitgew. Mittelwert', tip: 'Jeder Wert zählt so lange, bis der nächste kommt – richtig bei unregelmäßigen Messintervallen' },
  integral: { label: 'Menge (Integral)', tip: 'Fläche unter der Kurve, z. B. m³/h → m³ oder kW → kWh' },
  sum: { label: 'Summe der Werte', tip: 'Einfache Summe aller Messwerte (z. B. für bereits gezählte Mengen je Messpunkt)' },
  delta: { label: 'Zählerdifferenz', tip: 'Zuwachs eines Zählers im Intervall; Zählerrücksetzungen werden erkannt' },
  min: { label: 'Minimum', tip: '' }, max: { label: 'Maximum', tip: '' },
  first: { label: 'Erster Wert', tip: '' }, last: { label: 'Letzter Wert', tip: '' },
  runtime: { label: 'Laufzeit [h]', tip: 'Zeit, in der der Wert über der Schaltschwelle liegt (z. B. Motor EIN)' },
  switches: { label: 'Schaltspiele', tip: 'Anzahl Einschaltvorgänge (Wert steigt über die Schaltschwelle)' },
  count: { label: 'Anzahl Werte', tip: '' },
};
const ANALOG = new Set(['mean', 'twmean', 'integral', 'sum', 'min', 'max', 'first', 'last']);

/** Einheit des Integrals bestimmen: m³/h -> m³, kW -> kW·h */
function integralUnit(unit) {
  const m = /^(.*)\/\s*(h|min|s|d)$/.exec(unit || '');
  if (m) return { unit: m[1].trim(), div: { h: 36e5, min: 6e4, s: 1e3, d: D }[m[2]] };
  return { unit: unit ? unit + '·h' : 'Wert·h', div: 36e5 };
}

/** Sinnvolle Kennzahl je Kurve vorschlagen */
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
  const mono = down <= Math.max(1, n * 0.01);          // steigend, einzelne Rücksetzungen erlaubt
  if (mono && c.vmax > c.vmin && /wh|m³|m3|stk|zähler|counter|zaehler|menge|total/i.test((c.unit || '') + ' ' + c.name)) return 'delta';
  return 'mean';
}
function aggOf(c) {
  const saved = S.settings.export && S.settings.export.agg && S.settings.export.agg[c.name];
  return saved || suggestAgg(c);
}

/* ------------------------------------------------------------------ Konfiguration */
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

/** Einstellungen (ohne Zeitraum) als Profil-Objekt */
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

/* ------------------------------------------------------------------ Dialog */
function openExport() {
  if (!S.curves.length) { setStatus('Bitte zuerst einen Ordner mit CSV-Dateien laden.'); return; }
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
    if (!cs.length) reason = 'Keine Kurve ausgewählt';
    else if (span <= 0) reason = 'Ungültiger Zeitraum';
    else if (iv.size) {
      if (minDt && iv.size < minDt * 0.99) reason = `Feiner als das Messintervall (${fmtInterval(minDt)})`;
      else if (iv.size > span) reason = 'Zeitraum kürzer als ein Intervall';
      else if (span / iv.size > 3e6) reason = 'Zu viele Intervalle';
    }
    res[iv.id] = reason;
  }
  return res;
}

function refreshExport() {
  const cfg = exCfg();
  const avail = intervalAvailability(cfg);
  let current = cfg.iv;
  for (const iv of INTERVALS) {
    const lbl = $('lbl_' + iv.id), inp = lbl.querySelector('input'), reason = avail[iv.id];
    inp.disabled = !!reason;
    lbl.classList.toggle('dis', !!reason);
    lbl.dataset.tip = reason ? `${iv.label} nicht möglich|${reason}` : `${iv.label}|${iv.id === 'raw' ? 'Alle Messwerte unverändert, eine Zeile je Zeitstempel' : 'Ein Wert je Intervall und Kurve'}`;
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
  try {
    const res = buildExport(c2, 10);
    $('exPreview').textContent = res.text + (res.more ? '\n…' : '');
    $('exInfo').textContent = res.info;
    $('exMsg').textContent = res.warn || '';
    $('exGo').disabled = !res.ok;
  } catch (e) {
    $('exPreview').textContent = ''; $('exMsg').textContent = e.message; $('exGo').disabled = true;
  }
}

/* ------------------------------------------------------------------ Intervalle */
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

/** Kennzahlen einer Kurve je Intervall berechnen */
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

  // Punktbezogene Kennzahlen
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
      if (fn === 'delta') A.delta[b] += v >= p ? v - p : v;          // Rücksetzung -> neuer Wert zählt ab 0
      if (fn === 'switches' && p <= cfg.thr && v > cfg.thr) A.sw[b]++;
    }
  }

  // Zeitbezogene Kennzahlen: jeder Wert gilt bis zum nächsten (max. Lückengrenze)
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

  // Eingefrorene Werte (nur bei Analogwerten sinnvoll)
  if (ANALOG.has(fn) && cfg.frozen > 0) {
    let rs = Math.max(0, i0 - 1);
    for (let i = rs + 1; i <= i1 && i <= n; i++) {
      if (i < n && i < i1 && vals[i] === vals[rs] && t[i] - t[i - 1] <= gap) continue;
      const tEnd = i < n && t[i] - t[i - 1] <= gap ? t[i] : t[i - 1];    // bei Lücke endet der Lauf am letzten Wert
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
 * Tabelle berechnen (für CSV und PDF-Bericht).
 * Ergebnis: { ok, header:[{text, unit}], rows:[{s, e, cells:[...], hint}], raw, warn, info, nb }
 */
function computeTable(cfg, limit = 0) {
  const cs = cfg.curves.map((x) => ({ c: S.curves[x.id], fn: x.fn })).filter((x) => x.c && x.c.t);
  if (!cs.length) return { ok: false, warn: 'Bitte mindestens eine Kurve auswählen.' };
  if (cfg.from == null || cfg.to == null || cfg.to < cfg.from) return { ok: false, warn: 'Bitte gültigen Zeitraum angeben.' };
  const from = cfg.from, toEx = cfg.to + 1000;
  const valsOf = (c) => (cfg.filtered && c.vf ? c.vf : c.v);
  const fname = (c) => c.name + (cfg.filtered && c.vf ? ' (gefiltert)' : '');

  if (cfg.iv === 'raw') {
    const header = [{ text: 'Zeitstempel', unit: '' }, ...cs.map(({ c }) => ({ text: fname(c), unit: c.unit || '' }))];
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
      info: `Rohwerte · ${cs.length} Kurve(n) · mind. ${est.toLocaleString('de-DE')} Zeilen`,
      warn: rows.length ? '' : 'Im gewählten Zeitraum liegen keine Werte.' };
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
  if (!nb) return { ok: false, warn: 'Im Zeitraum liegt kein vollständiges Intervall. Zeitraum vergrößern oder „Nur vollständige Intervalle“ abwählen.' };

  const header = [{ text: 'Beginn', unit: '' }, { text: 'Ende', unit: '' }];
  const cols = [];
  for (const { c, fn } of cs) {
    header.push({ text: `${fname(c)} – ${AGG[fn].label.replace(/ \[h\]$/, '')}`, unit: aggUnit(c, fn), fn });
    cols.push({ c, fn, kind: 'main' });
    if (cfg.xMin && fn !== 'min') { header.push({ text: `${fname(c)} – Minimum`, unit: c.unit || '' }); cols.push({ c, fn: 'min', kind: 'x' }); }
    if (cfg.xMax && fn !== 'max') { header.push({ text: `${fname(c)} – Maximum`, unit: c.unit || '' }); cols.push({ c, fn: 'max', kind: 'x' }); }
    if (cfg.xCount && fn !== 'count') { header.push({ text: `${fname(c)} – Anzahl`, unit: '' }); cols.push({ c, fn: 'count', kind: 'x' }); }
    if (cfg.xAvail) { header.push({ text: `${fname(c)} – Verfügbarkeit`, unit: '%' }); cols.push({ c, fn: 'avail', kind: 'avail' }); }
  }
  if (cfg.hint) header.push({ text: 'Datenqualität', unit: '' });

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
        if (A.cnt[k] === 0) hints.push(`${c.name}: keine Daten`);
        else if (av < cfg.minAvail) hints.push(`${c.name}: ${Math.round(av)} % Daten`);
        if (A.frozen[k] && ANALOG.has(fn)) hints.push(`${c.name}: Wert eingefroren`);
      }
      if (hints.length) lowCnt++;
    }
    rows.push({ s: starts[k], e: ends[k], cells, hint: hints.join('; ') || (cfg.hint ? 'OK' : '') });
  }
  return { ok: rows.length > 0, raw: false, header, rows, more, nb,
    info: `${INTERVALS.find((x) => x.id === cfg.iv).label} · ${nb.toLocaleString('de-DE')} Intervall(e) · ${cs.length} Kurve(n)`
      + (cfg.hint && lowCnt ? ` · ${lowCnt} mit Qualitätshinweis` : ''),
    warn: rows.length ? '' : 'Keine Daten in den Intervallen.' };
}

/** Zahl für Ausgabe formatieren */
function fmtOut(v, cfg, raw) {
  if (v == null || !isFinite(v)) return '';
  let s;
  if (cfg.digits === 'auto' || raw) s = String(raw ? v : +v.toPrecision(10));
  else s = Number.isInteger(v) ? String(v) : v.toFixed(+cfg.digits);
  return cfg.dec === ',' ? s.replace('.', ',') : s;
}

function buildExport(cfg, limit = 0) {
  const T = computeTable(cfg, limit);
  if (!T.ok) return { ok: false, text: '', info: T.info || '', warn: T.warn };
  const d = cfg.delim;
  const fmtT = cfg.timeFmt === 'iso' ? fmtISO : (t, ms) => fmtDT(t, ms);
  const q = (h) => (h.includes(d) || h.includes('"') ? '"' + h.replace(/"/g, '""') + '"' : h);
  const lines = [T.header.map((h) => q(h.text + (h.unit ? ` [${h.unit}]` : ''))).join(d)];
  const hasMs = T.raw && T.rows.some((r) => r.s % 1000 !== 0);
  for (const r of T.rows) {
    const cells = T.raw ? [fmtT(r.s, hasMs)] : [fmtT(r.s, false), fmtT(r.e - 1000, false)];
    for (const v of r.cells) cells.push(fmtOut(v, cfg, T.raw));
    if (!T.raw && cfg.hint) cells.push(q(r.hint));
    lines.push(cells.join(d));
  }
  return { ok: true, text: lines.join('\r\n'), more: T.more, rows: T.rows.length, info: T.info, warn: T.warn };
}

async function doExport() {
  const cfg = exCfg();
  saveExportPrefs();
  $('exGo').disabled = true;
  setStatus('Erzeuge Export …');
  Busy.show('Export wird erstellt', 'Werte werden berechnet …', false, 150);
  await new Promise((r) => setTimeout(r, 30));
  try {
    const res = buildExport(cfg, 0);
    if (!res.ok) { $('exMsg').textContent = res.warn; return; }
    const iv = INTERVALS.find((x) => x.id === cfg.iv);
    const stamp = (t) => toInput(t).replace(/[-:]/g, '').replace('T', '_').slice(0, 13);
    Busy.hide();
    const filename = `SeriesTrace_${iv.label.replace(/\s+/g, '')}_${stamp(cfg.from)}-${stamp(cfg.to)}.csv`;
    try {
      const r = await api('/api/save', { filename, content: res.text, kind: 'csv', initialDir: S.settings.exportDir || null });
      if (!r.path) { setStatus('Export abgebrochen.'); return; }
      S.settings.exportDir = r.path.replace(/[\\/][^\\/]*$/, '');
      saveSettings();
      toast(`Export gespeichert: ${r.path}`, `${res.rows.toLocaleString('de-DE')} Zeilen`);
    } catch (e) {
      const blob = new Blob(['﻿' + res.text], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = filename; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Export als Download gespeichert', `${res.rows.toLocaleString('de-DE')} Zeilen`);
    }
    $('exportDlg').close();
  } finally {
    Busy.hide();
    $('exGo').disabled = false;
  }
}

/* ------------------------------------------------------------------ Exportprofile */
function fillProfileSelect() {
  const profs = S.settings.exportProfiles || {};
  const names = Object.keys(profs).sort((a, b) => a.localeCompare(b, 'de'));
  $('exProfile').innerHTML = '<option value="">– Profil wählen –</option>' + names.map((n) => `<option>${esc(n)}</option>`).join('');
  $('exProfDel').disabled = true;
}
$('exProfile').onchange = () => {
  const n = $('exProfile').value;
  $('exProfDel').disabled = !n;
  if (!n) return;
  applyProfileToUI(S.settings.exportProfiles[n]);
  $('exProfName').value = n;
  refreshExport();
  toast(`Profil „${n}“ geladen`);
};
$('exProfSave').onclick = () => {
  const n = $('exProfName').value.trim();
  if (!n) { $('exProfName').focus(); $('exMsg').textContent = 'Bitte einen Namen für das Profil eingeben.'; return; }
  S.settings.exportProfiles = S.settings.exportProfiles || {};
  S.settings.exportProfiles[n] = exProfileFromUI();
  saveSettings();
  fillProfileSelect();
  $('exProfile').value = n; $('exProfDel').disabled = false;
  toast(`Profil „${n}“ gespeichert`);
};
$('exProfDel').onclick = () => {
  const n = $('exProfile').value;
  if (!n) return;
  delete S.settings.exportProfiles[n];
  saveSettings(); fillProfileSelect();
  toast(`Profil „${n}“ gelöscht`);
};

/* ------------------------------------------------------------------ Ereignisse */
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
$('exYearStart').innerHTML = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  .map((m, i) => `<option value="${i}">${m}</option>`).join('');
