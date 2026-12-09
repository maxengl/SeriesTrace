// SPDX-License-Identifier: MIT
/* SeriesTrace – Analyse (Seitenleiste) und Kurven-Dialoge (Filter bzw. Ereignisse) */
'use strict';

/* ================================================================== Kurven-Konfiguration */
function defaultCfg() {
  return {
    filter: { outlier: { on: false, win: 6e5, sigma: 3 }, smooth: { type: 'none', win: 3e5, twoSided: true } },
    hl: { type: 'none', hi: null, lo: null, ref: 'value', refValue: null, refWin: 36e5, refCurve: null,
      mode: 'pct', tol: 10, dir: 'both', rate: null, per: 6e4, minDur: 0, merge: 0, color: '#d40000' },
  };
}
function mergeCfg(saved) {
  const d = defaultCfg();
  if (!saved) return d;
  return {
    filter: { outlier: { ...d.filter.outlier, ...(saved.filter && saved.filter.outlier) },
      smooth: { ...d.filter.smooth, ...(saved.filter && saved.filter.smooth) } },
    hl: { ...d.hl, ...saved.hl },
  };
}
const hasFilter = (c) => !!c.vf;
const hasHl = (c) => c.cfg && c.cfg.hl.type !== 'none';

/** Filter + Ereignisse neu berechnen */
function recomputeCurve(c) {
  const t0 = performance.now();
  c.vf = Filters.apply(c, c.cfg.filter);
  c._fTime = performance.now() - t0;
}
function recomputeHighlights() {
  // Name der Referenzkurve -> aktuelle ID (IDs können sich beim Neuladen ändern)
  for (const c of S.curves) {
    const hl = c.cfg.hl;
    if (hl.type === 'dev' && hl.ref === 'curve' && hl.refCurveName) {
      const rc = S.curves.find((x) => x.name === hl.refCurveName);
      hl.refCurve = rc ? rc.id : null;
    }
    c.hlRes = hasHl(c) ? Filters.events(c, dv(c), hl, S.curves) : null;
  }
}
function afterCurveChange() {
  recomputeHighlights();
  renderLegend();
  scheduleBase();
  scheduleStats();
  updateDetailSoon();
}

/* ================================================================== Dialog */
const CD = { id: null, timer: 0 };
const unitOpts = '<option value="s">s</option><option value="min">min</option><option value="h">h</option><option value="d">Tage</option>';
for (const id of ['cdOutWinU', 'cdSmWinU', 'cdRefWinU', 'cdMinDurU', 'cdMergeU']) $(id).innerHTML = unitOpts;

function setDur(numId, unitId, ms) { const d = durTo(ms); $(numId).value = d.num; $(unitId).value = d.unit; }
const numStr = (x) => (x == null ? '' : String(x).replace('.', ','));

function openCurveDlg(id, focus) {
  if (!S.curves.length) { setStatus('Bitte zuerst Daten laden.'); return; }
  const c = S.curves.find((x) => x.id === id) || axisCurve() || S.curves[0];
  CD.id = c.id;
  $('cdCurve').innerHTML = S.curves.map((x) => `<option value="${x.id}">${esc(x.name)}${x.unit ? ' [' + esc(x.unit) + ']' : ''}</option>`).join('');
  loadCurveDlg(c);
  // Filter und Ereignisse sind getrennte Dialoge (gleiches Fenster, jeweils nur ein Bereich sichtbar)
  const dlg = $('curveDlg'), mode = focus === 'hl' ? 'hl' : 'filter';
  dlg.dataset.mode = mode;
  $('cdTitle').textContent = mode === 'hl' ? 'Ereignisse' : 'Filter';
  if (!dlg.open) dlg.show();          // nicht modal: Diagramm bleibt bedienbar (Live-Vorschau)
  (mode === 'hl' ? $('cdHlType') : $('cdSmType')).focus();
}

function loadCurveDlg(c) {
  $('cdCurve').value = c.id;
  const f = c.cfg.filter, h = c.cfg.hl;
  $('cdOutOn').checked = !!f.outlier.on;
  setDur('cdOutWin', 'cdOutWinU', f.outlier.win);
  $('cdOutSig').value = numStr(f.outlier.sigma);
  $('cdSmType').value = f.smooth.type;
  setDur('cdSmWin', 'cdSmWinU', f.smooth.win);
  $('cdTwo').checked = f.smooth.twoSided !== false;
  $('cdHlType').value = h.type;
  $('cdHi').value = numStr(h.hi); $('cdLo').value = numStr(h.lo);
  $('cdRef').value = h.ref; $('cdRefVal').value = numStr(h.refValue);
  setDur('cdRefWin', 'cdRefWinU', h.refWin);
  $('cdRefCurve').innerHTML = S.curves.filter((x) => x.id !== c.id).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
  if (h.refCurve != null) $('cdRefCurve').value = h.refCurve;
  $('cdTol').value = numStr(h.tol); $('cdTolMode').value = h.mode; $('cdDir').value = h.dir;
  $('cdRate').value = numStr(h.rate); $('cdRatePer').value = String(h.per);
  setDur('cdMinDur', 'cdMinDurU', h.minDur || 0);
  if (!h.minDur) $('cdMinDurU').value = 's';
  setDur('cdMerge', 'cdMergeU', h.merge || 0);
  if (!h.merge) { $('cdMerge').value = '0'; $('cdMergeU').value = 'min'; }
  $('cdHlColor').value = h.color || '#d40000';
  // sinnvolle Vorschläge für leere Felder
  if (h.hi == null && h.lo == null && c.n) {
    $('cdHi').placeholder = 'z. B. ' + fmtNum(c.vmax);
    $('cdLo').placeholder = 'z. B. ' + fmtNum(c.vmin);
  }
  if (h.refValue == null && c.n) $('cdRefVal').placeholder = 'z. B. ' + fmtNum((c.vmin + c.vmax) / 2);
  updateCurveDlgVis(c);
}

function updateCurveDlgVis(c) {
  const sm = $('cdSmType').value, ht = $('cdHlType').value, ref = $('cdRef').value;
  $('cdSmWinRow').hidden = sm === 'none';
  $('cdSmWinLbl').textContent = sm === 'pt1' ? 'Zeitkonstante' : 'Fenster';
  $('cdTwoRow').hidden = sm !== 'pt1';
  for (const el of document.querySelectorAll('#cdHlBox [data-hl]')) {
    el.hidden = el.dataset.hl === 'any' ? ht === 'none' : el.dataset.hl !== ht;
  }
  for (const el of document.querySelectorAll('#cdHlBox [data-ref]')) el.hidden = el.dataset.ref !== ref;
  // Infos
  const fi = [];
  if (c.vf) {
    if (sm !== 'none' && sm !== 'pt1' && c.dt) {
      const ms = durFrom($('cdSmWin').value, $('cdSmWinU').value) || 0;
      fi.push(`Fenster ≈ ${Filters.points(c.dt, ms).toLocaleString('de-DE')} Messpunkte`);
    }
    if (c.vf.info) fi.push(c.vf.info);
    fi.push(`berechnet in ${Math.round(c._fTime || 0)} ms`);
  } else fi.push('Kein Filter aktiv – es wird das Originalsignal angezeigt.');
  $('cdFilterInfo').textContent = fi.join(' · ');
  const r = c.hlRes;
  if (!r) $('cdHlInfo').textContent = '';
  else {
    const tot = r.events.reduce((s, e) => s + e.dur, 0), span = (c.tmax - c.tmin) || 1;
    $('cdHlInfo').textContent = `${r.events.length.toLocaleString('de-DE')}${r.truncated ? '+' : ''} Ereignis(se) · gesamt ${fmtDur(tot)} (${(tot / span * 100).toLocaleString('de-DE', { maximumFractionDigits: 2 })} % der Zeit)`;
  }
}

function readCurveDlg(c) {
  const g = (id) => parseNum($(id).value);
  const refId = $('cdRefCurve').value === '' ? null : +$('cdRefCurve').value;
  const rc = S.curves.find((x) => x.id === refId);
  return {
    filter: {
      outlier: { on: $('cdOutOn').checked, win: durFrom($('cdOutWin').value, $('cdOutWinU').value) || 6e5, sigma: g('cdOutSig') || 3 },
      smooth: { type: $('cdSmType').value, win: durFrom($('cdSmWin').value, $('cdSmWinU').value) || 3e5, twoSided: $('cdTwo').checked },
    },
    hl: {
      type: $('cdHlType').value, hi: g('cdHi'), lo: g('cdLo'),
      ref: $('cdRef').value, refValue: g('cdRefVal'), refWin: durFrom($('cdRefWin').value, $('cdRefWinU').value) || 36e5,
      refCurve: refId, refCurveName: rc ? rc.name : null,
      mode: $('cdTolMode').value, tol: g('cdTol') ?? 10, dir: $('cdDir').value,
      rate: g('cdRate'), per: +$('cdRatePer').value,
      minDur: durFrom($('cdMinDur').value, $('cdMinDurU').value) || 0,
      merge: durFrom($('cdMerge').value, $('cdMergeU').value) || 0, color: $('cdHlColor').value,
    },
  };
  void c;
}

async function applyCurveDlg() {
  const c = S.curves.find((x) => x.id === CD.id);
  if (!c) return;
  const cfg = readCurveDlg(c);
  const filterChanged = JSON.stringify(cfg.filter) !== JSON.stringify(c.cfg.filter);
  c.cfg = cfg;
  S.settings.curveCfg[c.name] = cfg;
  saveSettings();
  await Spin.run(filterChanged ? 'Filter wird berechnet …' : 'Ereignisse werden gesucht …', () => {
    if (filterChanged) recomputeCurve(c);
    afterCurveChange();
  }, c.n);
  updateCurveDlgVis(c);
}

$('curveDlg').addEventListener('input', (e) => {
  if (e.target.id === 'cdCurve') return;
  updateCurveDlgVis(S.curves.find((x) => x.id === CD.id));
  clearTimeout(CD.timer); CD.timer = setTimeout(applyCurveDlg, 300);
});
$('curveDlg').addEventListener('change', (e) => {
  if (e.target.id === 'cdCurve') { CD.id = +e.target.value; loadCurveDlg(S.curves.find((x) => x.id === CD.id)); return; }
  clearTimeout(CD.timer); applyCurveDlg();
});
$('cdReset').onclick = async () => {
  const c = S.curves.find((x) => x.id === CD.id);
  const d = defaultCfg();
  if ($('curveDlg').dataset.mode === 'hl') c.cfg = { ...c.cfg, hl: d.hl };   // nur den Teil dieses Dialogs
  else c.cfg = { ...c.cfg, filter: d.filter };
  if (JSON.stringify(c.cfg) === JSON.stringify(d)) delete S.settings.curveCfg[c.name];
  else S.settings.curveCfg[c.name] = c.cfg;
  saveSettings();
  await Spin.run('Wird zurückgesetzt …', () => { recomputeCurve(c); afterCurveChange(); }, c.n);
  loadCurveDlg(c);
};

/* ================================================================== Analyse (Seitenleiste) */
const DT = { open: false, tab: 'kpi', id: null, timer: 0 };

function openDetail(id) {
  if (!S.curves.length) { setStatus('Bitte zuerst Daten laden.'); return; }
  DT.open = true;
  $('detail').hidden = false;
  document.body.classList.add('with-detail');
  $('tbDetail').classList.add('on');
  const c = S.curves.find((x) => x.id === id) || axisCurve() || S.curves[0];
  DT.id = c.id;
  fillDetailSelect();
  updateDetailSpin();
}
function closeDetail() {
  DT.open = false;
  $('detail').hidden = true;
  document.body.classList.remove('with-detail');
  $('tbDetail').classList.remove('on');
}
function fillDetailSelect() {
  $('dCurve').innerHTML = S.curves.map((x) => `<option value="${x.id}">${esc(x.name)}${x.unit ? ' [' + esc(x.unit) + ']' : ''}</option>`).join('');
  if (DT.id != null) $('dCurve').value = DT.id;
}
function updateDetailSoon() { if (DT.open) { clearTimeout(DT.timer); DT.timer = setTimeout(updateDetailSpin, 150); } }
/** Analyse neu berechnen – bei vielen Werten mit Ladeanzeige */
function updateDetailSpin() {
  const c = DT.open && S.view && S.curves.find((x) => x.id === DT.id);
  if (!c || !c.t) return;
  const { a, b } = detailRange();
  return Spin.run('Analyse wird berechnet …', updateDetail, ub(c.t, b) - lb(c.t, a));
}
S.listeners.push(updateDetailSoon);

function detailRange() {
  if (S.ana.on) return { a: Math.min(S.ana.a, S.ana.b), b: Math.max(S.ana.a, S.ana.b), label: 'Analysebereich A–B' };
  return { a: S.view.t0, b: S.view.t1, label: 'Aktuelle Ansicht' };
}

function updateDetail() {
  if (!DT.open || !S.view) return;
  const c = S.curves.find((x) => x.id === DT.id);
  if (!c || !c.t) return;
  const { a, b, label } = detailRange();
  $('dRange').textContent = `${label}: ${fmtDT(a)} – ${fmtDT(b)} (${fmtDur(b - a)})${c.vf ? ' · gefilterte Werte' : ''}`;
  const v = dv(c), lo = lb(c.t, a), hi = ub(c.t, b);
  const sorted = DT.tab === 'kpi' || DT.tab === 'hist' ? v.slice(lo, hi).sort() : null;   // nur wenn gebraucht
  const st = calcStats(c, a, b);
  if (DT.tab === 'kpi') renderKpi(c, st, sorted, lo, hi, a, b);
  if (DT.tab === 'hist') renderHist(c, st, sorted);
  if (DT.tab === 'dur') renderDuration(c, a, b);
  if (DT.tab === 'day') renderDayProfile(c, a, b);
  if (DT.tab === 'xy') {
    const sel = $('dXYCurve'), prev = sel.value;
    sel.innerHTML = S.curves.filter((x) => x.id !== c.id && x.t).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
    if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
    renderXY(c, a, b);
  }
  if (DT.tab === 'ev') renderEvents(c, a, b);
}

function pctl(sorted, p) {
  const n = sorted.length;
  if (!n) return NaN;
  const x = (n - 1) * p, i = Math.floor(x), f = x - i;
  return i + 1 < n ? sorted[i] + f * (sorted[i + 1] - sorted[i]) : sorted[i];
}

/** Erklärungen zu den Kennzahlen (Tooltip auf der Bezeichnung) */
const KPI_TIPS = {
  'Anzahl Werte': 'Messwerte im gewählten Bereich. „Erwartet“ ergibt sich aus dem typischen Messintervall; die Verfügbarkeit zeigt, wie lückenlos die Daten sind.',
  'Minimum': 'Kleinster Wert im Bereich und der Zeitpunkt, an dem er auftrat.',
  'Maximum': 'Größter Wert im Bereich und der Zeitpunkt, an dem er auftrat.',
  'Spannweite': 'Maximum minus Minimum.',
  'Mittelwert': 'Arithmetischer Mittelwert: Summe aller Werte geteilt durch ihre Anzahl. Jeder Wert zählt gleich – unabhängig vom Zeitabstand.',
  'Zeitgew. Mittelwert': 'Jeder Wert zählt so lange, wie er gilt (Trapezregel). Bei unregelmäßigen Messintervallen aussagekräftiger als der einfache Mittelwert.',
  'Median': 'Mittlerer Wert der sortierten Werte: die Hälfte liegt darunter, die Hälfte darüber. Unempfindlich gegen Ausreißer.',
  'Standardabweichung': 'Typische Abweichung der Werte vom Mittelwert (empirisch, n−1). Maß für die Streuung.',
  'Variationskoeffizient': 'Standardabweichung im Verhältnis zum Mittelwert in %. Macht die Streuung unterschiedlich großer Signale vergleichbar.',
  'Perzentile P5 / P25 / P75 / P95': 'Unter P5 liegen 5 % der Werte, unter P25 ein Viertel, unter P75 drei Viertel, unter P95 95 %.',
  'Interquartilsabstand': 'P75 minus P25: Bereich, in dem die mittlere Hälfte der Werte liegt. Robustes Streuungsmaß.',
  'Start- / Endwert / Δ': 'Erster und letzter Wert im Bereich und ihre Differenz (Ende − Start), z. B. Zuwachs eines Zählers.',
  'Integral über die Zeit': 'Fläche unter der Kurve (Trapezregel), umgerechnet auf Stunden bzw. Tage – z. B. Durchfluss in m³/h ergibt die Menge in m³.',
  'Abgedeckte Zeit': 'Zeit zwischen dem ersten und dem letzten Wert im Bereich.',
  'Ereignisse': 'Anzahl und Gesamtdauer der erkannten Ereignisse im Bereich sowie ihr Anteil an der Zeit.',
};

function renderKpi(c, st, sorted, lo, hi, a, b) {
  const u = c.unit ? ' ' + esc(c.unit) : '';
  const rows = [];
  if (!st) { $('dKpi').innerHTML = '<tr><td>Keine Werte im Bereich.</td></tr>'; return; }
  let integ = 0;
  for (let i = lo + 1; i < hi; i++) integ += (dv(c)[i] + dv(c)[i - 1]) / 2 * (c.t[i] - c.t[i - 1]);
  const covered = hi - lo > 1 ? c.t[hi - 1] - c.t[lo] : 0;
  const expected = c.dt ? Math.floor((b - a) / c.dt) + 1 : null;
  rows.push(['Anzahl Werte', st.n.toLocaleString('de-DE') + (expected ? ` <span class="muted">(erwartet ≈ ${expected.toLocaleString('de-DE')}, Verfügbarkeit ${Math.min(100, st.n / expected * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %)</span>` : '')]);
  rows.push(['Minimum', `${fmtNum(st.mn)}${u} <span class="muted">am ${fmtDT(st.mnT)}</span>`]);
  rows.push(['Maximum', `${fmtNum(st.mx)}${u} <span class="muted">am ${fmtDT(st.mxT)}</span>`]);
  rows.push(['Spannweite', fmtNum(st.range) + u]);
  rows.push(['Mittelwert', fmtCalc(st.mean) + u]);
  rows.push(['Zeitgew. Mittelwert', fmtCalc(st.tw) + u]);
  rows.push(['Median', fmtCalc(st.median) + u]);
  rows.push(['Standardabweichung', fmtCalc(st.std) + u]);
  rows.push(['Variationskoeffizient', st.mean ? fmtCalc(st.std / Math.abs(st.mean) * 100) + ' %' : '–']);
  rows.push(['Perzentile P5 / P25 / P75 / P95', [0.05, 0.25, 0.75, 0.95].map((p) => fmtCalc(pctl(sorted, p))).join(' / ') + u]);
  rows.push(['Interquartilsabstand', fmtCalc(pctl(sorted, 0.75) - pctl(sorted, 0.25)) + u]);
  rows.push(['Start- / Endwert / Δ', `${fmtNum(st.first)} / ${fmtNum(st.last)} / ${fmtNum(st.delta)}${u}`]);
  const iu = !c.unit ? '' : /\/h$/.test(c.unit) ? c.unit.replace(/\/h$/, '') : /\/d$/.test(c.unit) ? '' : c.unit + '·h';
  rows.push(['Integral über die Zeit', fmtCalc(/\/d$/.test(c.unit || '') ? integ / D : integ / 36e5) + (iu ? ' ' + esc(iu) : (c.unit ? ' ' + esc(c.unit.replace(/\/d$/, '')) : ' (Wert × h)'))
    + ' <span class="muted">z. B. Durchfluss m³/h → Menge m³</span>']);
  rows.push(['Abgedeckte Zeit', fmtDur(covered)]);
  if (c.hlRes) {
    const evs = c.hlRes.events.filter((e) => e.t1 >= a && e.t0 <= b);
    const tot = evs.reduce((s, e) => s + Math.min(e.t1 + (c.dt || 0), b) - Math.max(e.t0, a), 0);
    rows.push(['Ereignisse', `${evs.length} Ereignis(se), ${fmtDur(tot)} (${(tot / (b - a) * 100).toLocaleString('de-DE', { maximumFractionDigits: 2 })} % der Zeit)`]);
  }
  $('dKpi').innerHTML = rows.map(([k, v]) => `<tr><th${KPI_TIPS[k] ? ` data-tip="${esc(k)}|${esc(KPI_TIPS[k])}"` : ''}>${k}</th><td>${v}</td></tr>`).join('');
}

function prepCanvas(cv, hgt, wOverride) {
  const w = wOverride || (cv.parentElement && cv.parentElement.clientWidth) || 420, dpr = wOverride ? 2 : (window.devicePixelRatio || 1);
  cv.style.width = w + 'px'; cv.style.height = hgt + 'px';
  cv.width = w * dpr; cv.height = hgt * dpr;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, hgt);
  ctx.font = '11px "Segoe UI", system-ui, sans-serif';
  return { ctx, w, h: hgt };
}

function renderHist(c, st, sorted, cv = $('dHist'), wO = 0, hO = 260, silent = false) {
  const { ctx, w, h } = prepCanvas(cv, hO, wO);
  const n = sorted.length;
  if (!n) { if (!silent) $('dHistInfo').textContent = 'Keine Werte im Bereich.'; return; }
  const lo = sorted[0], hi = sorted[n - 1];
  const step = hi > lo ? niceStep(hi - lo, Math.min(40, Math.max(8, Math.round(Math.sqrt(n))))) : 1;
  const b0 = Math.floor(lo / step) * step, nb = Math.max(1, Math.ceil((hi - b0) / step + 1e-9) || 1);
  const counts = new Array(nb).fill(0);
  for (let i = 0; i < n; i++) counts[Math.min(nb - 1, Math.floor((sorted[i] - b0) / step))]++;
  const maxC = Math.max(...counts);
  const L = 44, R = 10, T = 10, B = 34, pw = w - L - R, ph = h - T - B;
  const xv = (val) => L + (val - b0) / (nb * step) * pw;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const yStep = niceStep(maxC / n * 100, 4);
  for (let p = 0; p <= maxC / n * 100 + 1e-9; p += yStep) {
    const y = T + ph - p / (maxC / n * 100) * ph;
    ctx.beginPath(); ctx.moveTo(L, y + 0.5); ctx.lineTo(L + pw, y + 0.5); ctx.stroke();
    ctx.fillText(fmtTick(p) + ' %', L - 4, y);
  }
  ctx.fillStyle = c.color;
  const bw = pw / nb;
  counts.forEach((k, i) => {
    if (!k) return;
    const bh = k / maxC * ph;
    ctx.fillRect(L + i * bw + 1, T + ph - bh, Math.max(1, bw - 2), bh);
  });
  ctx.fillStyle = '#444'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const xs = niceStep(nb * step, Math.max(2, pw / 70));
  for (let x = Math.ceil(b0 / xs) * xs; x <= b0 + nb * step + 1e-9; x += xs) ctx.fillText(fmtTick(x), xv(x), T + ph + 6);
  const vline = (val, dash, col) => {
    ctx.strokeStyle = col; ctx.setLineDash(dash); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(Math.round(xv(val)) + 0.5, T); ctx.lineTo(Math.round(xv(val)) + 0.5, T + ph); ctx.stroke();
    ctx.setLineDash([]); ctx.lineWidth = 1;
  };
  vline(st.mean, [], '#111');
  vline(st.median, [4, 3], '#111');
  const band = c.hlRes && c.hlRes.band;
  if (band && band.kind === 'const') for (const val of [band.hi, band.lo]) if (val != null && val >= b0 && val <= b0 + nb * step) vline(val, [2, 2], c.cfg.hl.color);
  if (!silent) $('dHistInfo').textContent = `${nb} Klassen à ${fmtNum(step)}${c.unit ? ' ' + c.unit : ''} · durchgezogen: Mittelwert ${fmtCalc(st.mean)}, gestrichelt: Median ${fmtNum(st.median)} · ${n.toLocaleString('de-DE')} Werte`;
}

/** Dauerlinie, zeitgewichtet: jeder Wert zählt so lange, bis der nächste kommt.
 *  Statt alle Werte zu sortieren (langsam und speicherhungrig bei Millionen Werten) werden die Zeitanteile
 *  in feine Werteklassen einsortiert – Aufwand O(n), Darstellung pixelgenau. Ungültige Werte (NaN/∞) zählen nicht. */
function durationData(c, a, b, nb = 4096) {
  const t = c.t, v = dv(c), lo = lb(t, a), hi = ub(t, b);
  if (hi - lo <= 0) return null;
  let vmin = Infinity, vmax = -Infinity;
  for (let i = lo; i < hi; i++) { const x = v[i]; if (x < vmin) vmin = x; if (x > vmax) vmax = x; }   // NaN fällt hier heraus
  if (!(vmin <= vmax) || !isFinite(vmin) || !isFinite(vmax)) return null;
  const gap = c.dt ? c.dt * 10 : Infinity, hold = c.dt || 1, span = vmax - vmin;
  if (span === 0) nb = 1;
  const w = new Float64Array(nb), bmin = new Float64Array(nb).fill(Infinity), bmax = new Float64Array(nb).fill(-Infinity);
  const k0 = span > 0 ? (nb - 1e-9) / span : 0;
  let tot = 0;
  for (let i = lo; i < hi; i++) {
    const x = v[i];
    if (!(x >= vmin && x <= vmax)) continue;           // NaN / ±∞
    let d = i + 1 < c.n ? Math.min(t[i + 1], b) - t[i] : hold;
    if (d > gap || d <= 0) d = hold;
    const k = Math.min(nb - 1, ((x - vmin) * k0) | 0);
    w[k] += d; tot += d;
    if (x < bmin[k]) bmin[k] = x; if (x > bmax[k]) bmax[k] = x;
  }
  if (!(tot > 0)) return null;
  return { w, bmin, bmax, tot, vmin, vmax };
}

function renderDuration(c, a, b, cv = $('dDur'), wO = 0, hO = 260) {
  const { ctx, w, h } = prepCanvas(cv, hO, wO);
  const dd = durationData(c, a, b);
  const L = 52, R = 12, T = 10, B = 30, pw = w - L - R, ph = h - T - B;
  if (!dd) {
    ctx.fillStyle = '#888'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Keine gültigen Werte im gewählten Bereich', L + pw / 2, T + ph / 2);
    return;
  }
  const { w: wt, bmin, bmax, tot, vmin, vmax } = dd;
  const r = padRange(vmin, vmax);
  const yv = (val) => T + (1 - (val - r.min) / (r.max - r.min)) * ph;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  const ys = niceStep(r.max - r.min, 5);
  for (let val = Math.ceil(r.min / ys) * ys; val <= r.max; val += ys) {
    ctx.beginPath(); ctx.moveTo(L, Math.round(yv(val)) + 0.5); ctx.lineTo(L + pw, Math.round(yv(val)) + 0.5); ctx.stroke();
    ctx.fillText(fmtTick(val), L - 4, yv(val));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let p = 0; p <= 100; p += 25) {
    const x = L + p / 100 * pw;
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, T); ctx.lineTo(Math.round(x) + 0.5, T + ph); ctx.stroke();
    ctx.fillText(p + ' %', x, T + ph + 6);
  }
  ctx.strokeStyle = c.color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath();
  let acc = 0, first = true;
  for (let k = wt.length - 1; k >= 0; k--) {          // vom größten zum kleinsten Wert
    if (!wt[k]) continue;
    const x0 = L + acc / tot * pw; acc += wt[k];
    const x1 = L + acc / tot * pw;
    if (first) { ctx.moveTo(x0, yv(bmax[k])); first = false; } else ctx.lineTo(x0, yv(bmax[k]));
    ctx.lineTo(x1, yv(bmin[k]));
  }
  ctx.stroke(); ctx.lineWidth = 1;
}

/** Tagesgang: alle Tage übereinandergelegt, mittleres Profil mit Min/Max-Band */
function renderDayProfile(c, a, b) {
  const { ctx, w, h } = prepCanvas($('dDay'), 300);
  const off = parseClock($('dDayStart').value);
  const t = c.t, v = dv(c), lo = lb(t, a), hi = ub(t, b);
  if (hi - lo < 2) { $('dDayInfo').textContent = 'Zu wenige Werte im Bereich.'; return; }
  const bins = 96, bw = D / bins;                       // 15-Minuten-Raster
  const sum = new Float64Array(bins), cnt = new Uint32Array(bins), mn = new Float64Array(bins).fill(Infinity), mx = new Float64Array(bins).fill(-Infinity);
  let gmin = Infinity, gmax = -Infinity;
  for (let i = lo; i < hi; i++) {
    const tod = (((t[i] - off) % D) + D) % D, k = Math.min(bins - 1, Math.floor(tod / bw)), x = v[i];
    sum[k] += x; cnt[k]++; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x;
    if (x < gmin) gmin = x; if (x > gmax) gmax = x;
  }
  const r = padRange(gmin, gmax);
  const L = 52, R = 12, T = 10, B = 30, pw = w - L - R, ph = h - T - B;
  const xOfTod = (tod) => L + tod / D * pw, yv = (val) => T + (1 - (val - r.min) / (r.max - r.min)) * ph;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  const ys = niceStep(r.max - r.min, 5);
  for (let val = Math.ceil(r.min / ys) * ys; val <= r.max; val += ys) {
    ctx.beginPath(); ctx.moveTo(L, Math.round(yv(val)) + 0.5); ctx.lineTo(L + pw, Math.round(yv(val)) + 0.5); ctx.stroke();
    ctx.fillText(fmtTick(val), L - 4, yv(val));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let hh = 0; hh <= 24; hh += 3) {
    const x = xOfTod(hh * 36e5);
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, T); ctx.lineTo(Math.round(x) + 0.5, T + ph); ctx.stroke();
    ctx.fillText(fmtClock(off + hh * 36e5).slice(0, 5), x, T + ph + 6);
  }
  // einzelne Tage (blass)
  const days = Math.ceil((b - a) / D);
  ctx.strokeStyle = 'rgba(0,0,0,0.10)'; ctx.lineWidth = 1;
  const gap = c.dt ? c.dt * 10 : Infinity;
  let drawn = 0;
  for (let d0 = Math.floor((a - off) / D) * D + off; d0 < b && drawn < 400; d0 += D, drawn++) {
    const i0 = lb(t, Math.max(d0, a)), i1 = lb(t, Math.min(d0 + D, b));
    if (i1 - i0 < 2) continue;
    const step = Math.max(1, Math.floor((i1 - i0) / pw));
    ctx.beginPath();
    for (let i = i0; i < i1; i += step) {
      const x = xOfTod(t[i] - d0), y = yv(v[i]);
      if (i === i0 || t[i] - t[i - step] > gap * step) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Min/Max-Band + Mittelwert
  ctx.fillStyle = rgba(c.color, 0.18); ctx.beginPath();
  let started = false;
  for (let k = 0; k < bins; k++) { if (!cnt[k]) continue; const x = xOfTod((k + 0.5) * bw); if (!started) { ctx.moveTo(x, yv(mx[k])); started = true; } else ctx.lineTo(x, yv(mx[k])); }
  for (let k = bins - 1; k >= 0; k--) { if (!cnt[k]) continue; ctx.lineTo(xOfTod((k + 0.5) * bw), yv(mn[k])); }
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = c.color; ctx.lineWidth = 2.4; ctx.beginPath(); started = false;
  for (let k = 0; k < bins; k++) { if (!cnt[k]) continue; const x = xOfTod((k + 0.5) * bw), y = yv(sum[k] / cnt[k]); if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y); }
  ctx.stroke(); ctx.lineWidth = 1;
  $('dDayInfo').textContent = `${Math.min(days, 400)} Tag(e) übereinandergelegt (grau) · farbig: mittlerer Tagesgang im 15-min-Raster · Band: Minimum bis Maximum`;
}

/** XY-Diagramm zweier Kurven mit Regressionsgerade */
function renderXY(c, a, b) {
  const { ctx, w, h } = prepCanvas($('dXY'), 320);
  const other = S.curves.find((x) => x.id === +$('dXYCurve').value);
  if (!other || other.id === c.id) { $('dXYInfo').textContent = 'Bitte eine zweite Kurve für die Y-Achse wählen.'; return; }
  const t = c.t, xv = dv(c), lo = lb(t, a), hi = ub(t, b);
  const ys = Formula && resampleDisplay(other, t.subarray(lo, hi));
  const xs = xv.subarray(lo, hi);
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i];
    if (y !== y) continue;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    if (x < xmin) xmin = x; if (x > xmax) xmax = x; if (y < ymin) ymin = y; if (y > ymax) ymax = y;
  }
  if (n < 3) { $('dXYInfo').textContent = 'Zu wenige gemeinsame Werte im Bereich.'; return; }
  const rx = padRange(xmin, xmax), ry = padRange(ymin, ymax);
  const L = 56, R = 12, T = 10, B = 34, pw = w - L - R, ph = h - T - B;
  const X = (x) => L + (x - rx.min) / (rx.max - rx.min) * pw, Y = (y) => T + (1 - (y - ry.min) / (ry.max - ry.min)) * ph;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const sY = niceStep(ry.max - ry.min, 5), sX = niceStep(rx.max - rx.min, Math.max(2, pw / 80));
  for (let y = Math.ceil(ry.min / sY) * sY; y <= ry.max; y += sY) { ctx.beginPath(); ctx.moveTo(L, Math.round(Y(y)) + 0.5); ctx.lineTo(L + pw, Math.round(Y(y)) + 0.5); ctx.stroke(); ctx.fillText(fmtTick(y), L - 4, Y(y)); }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let x = Math.ceil(rx.min / sX) * sX; x <= rx.max; x += sX) { ctx.beginPath(); ctx.moveTo(Math.round(X(x)) + 0.5, T); ctx.lineTo(Math.round(X(x)) + 0.5, T + ph); ctx.stroke(); ctx.fillText(fmtTick(x), X(x), T + ph + 6); }
  ctx.fillStyle = rgba(c.color, n > 5000 ? 0.15 : 0.45);
  const step = Math.max(1, Math.floor(xs.length / 30000));
  for (let i = 0; i < xs.length; i += step) { const y = ys[i]; if (y !== y) continue; ctx.fillRect(X(xs[i]) - 1.5, Y(y) - 1.5, 3, 3); }
  const den = n * sxx - sx * sx, slope = den ? (n * sxy - sx * sy) / den : 0, icpt = (sy - slope * sx) / n;
  const rr = Math.sqrt(Math.max(0, (n * sxx - sx * sx) * (n * syy - sy * sy)));
  const r2 = rr ? Math.pow((n * sxy - sx * sy) / rr, 2) : 0;
  ctx.save(); ctx.beginPath(); ctx.rect(L, T, pw, ph); ctx.clip();
  ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
  ctx.beginPath(); ctx.moveTo(X(rx.min), Y(icpt + slope * rx.min)); ctx.lineTo(X(rx.max), Y(icpt + slope * rx.max)); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#444'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(`X: ${c.name}${c.unit ? ' [' + c.unit + ']' : ''}`, L + pw / 2, h - 1);
  $('dXYInfo').innerHTML = `Y: <b>${esc(other.name)}</b> · ${n.toLocaleString('de-DE')} Wertepaare · Ausgleichsgerade y = ${fmtCalc(slope)}·x ${icpt < 0 ? '−' : '+'} ${fmtNum(Math.abs(icpt))} · Bestimmtheitsmaß R² = <b>${fmtNum(r2)}</b>`
    + ` <span class="muted">(1 = perfekter linearer Zusammenhang, 0 = keiner)</span>`;
}
function resampleDisplay(c, ts) {
  return Formula.resample ? Formula.resample({ ...c, v: dv(c) }, ts) : new Float64Array(ts.length).fill(NaN);
}

function renderEvents(c, a, b) {
  if (!c.hlRes) {
    $('dEvSum').innerHTML = `<p class="muted">Für diese Kurve ist keine Ereigniserkennung eingerichtet.</p><button type="button" id="dEvSetup">Ereignisse einrichten…</button>`;
    $('dEvSetup').onclick = () => openCurveDlg(c.id, 'hl');
    $('dEv').innerHTML = '';
    return;
  }
  if (!S.ana.on) { a = -Infinity; b = Infinity; }     // ohne Analysebereich: alle Ereignisse
  const all = c.hlRes.events, idx = [];
  for (let i = 0; i < all.length; i++) if (all[i].t1 >= a && all[i].t0 <= b) idx.push(i);
  const evs = idx.map((i) => all[i]);
  const tot = evs.reduce((s, e) => s + e.dur, 0), longest = evs.reduce((m, e) => (e.dur > m ? e.dur : m), 0);
  $('dEvSum').innerHTML = `<div class="ev-sum"><b>${evs.length.toLocaleString('de-DE')}</b> Ereignis(se) ${S.ana.on ? 'im Analysebereich' : 'in allen Daten'} · gesamt <b>${fmtDur(tot)}</b> · längstes ${fmtDur(longest)}</div><div class="muted small">Zeile anklicken, um zum Ereignis zu springen.</div>`;
  const u = c.unit ? ' ' + esc(c.unit) : '';
  $('dEv').innerHTML = '<thead><tr><th>#</th><th class="l">Beginn</th><th class="l">Ende</th><th>Dauer</th><th>Extrem</th></tr></thead><tbody>'
    + evs.slice(0, 2000).map((e, i) => `<tr data-i="${idx[i]}"${idx[i] === DT.selEv ? ' class="sel"' : ''}><td>${i + 1}</td><td class="l">${fmtDT(e.t0)}</td><td class="l">${fmtDate(e.t1) === fmtDate(e.t0) ? fmtClock(e.t1) : fmtDT(e.t1)}</td><td>${fmtDurShort(e.dur)}</td><td>${fmtNum(e.ext)}${u}</td></tr>`).join('')
    + '</tbody>' + (evs.length > 2000 ? '<tfoot><tr><td colspan="5" class="muted">… nur die ersten 2000 angezeigt</td></tr></tfoot>' : '');
}

$('dEv').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const c = S.curves.find((x) => x.id === DT.id), ev = c.hlRes.events[+tr.dataset.i];
  const padT = Math.max((ev.t1 - ev.t0) * 0.6, (c.dt || 6e4) * 20);
  pushHist(true);
  DT.selEv = +tr.dataset.i;
  S.pinT = ev.extT;
  setView(ev.t0 - padT, ev.t1 + padT);
  for (const r of $('dEv').querySelectorAll('tr.sel')) r.classList.remove('sel');
  tr.classList.add('sel');
});
$('dClose').onclick = closeDetail;
$('dCurve').onchange = () => { DT.id = +$('dCurve').value; updateDetailSpin(); };
$('dTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  DT.tab = b.dataset.tab;
  for (const x of $('dTabs').children) x.classList.toggle('on', x === b);
  for (const p of document.querySelectorAll('#detail [data-pane]')) p.hidden = p.dataset.pane !== DT.tab;
  updateDetailSpin();
});

function fmtDurShort(ms) {
  if (ms < 6e4) return Math.round(ms / 1e3) + ' s';
  if (ms < 36e5) return Math.round(ms / 6e4) + ' min';
  if (ms < D) return (ms / 36e5).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' h';
  return (ms / D).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' T';
}

$('dDayStart').addEventListener('change', updateDetail);
$('dXYCurve').addEventListener('change', updateDetail);
