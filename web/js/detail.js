// SPDX-License-Identifier: MIT
/* SeriesTrace – analysis (side panel) and curve dialogs (filters and events) */
'use strict';

/* ================================================================== curve configuration */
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

/** Recalculate filter + events */
function recomputeCurve(c) {
  const t0 = performance.now();
  c.vf = Filters.apply(c, c.cfg.filter);
  c._fTime = performance.now() - t0;
}
/** Calculate the filter of a curve in the calculation thread (window stays responsive). false = cancelled */
async function filterCurve(c) {
  const f = c.cfg.filter;
  if (c.lazy && !c.isRange && Lazy.isEnvelope(c)) { c.vf = null; c._fTime = 0; return true; }   // zoomed out: envelope
  if (!(f.outlier && f.outlier.on) && !(f.smooth && f.smooth.type !== 'none')) { c.vf = null; c._fTime = 0; return true; }
  const t0 = performance.now();
  try {
    const r = await Compute.run('f' + c.id, 'filter', { t: c.t, v: c.v, dt: c.dt, cfg: f });
    c.vf = r.vf;
    if (c.vf) { c.vf.info = r.info; c.vf.replaced = r.replaced; }
    c._fTime = performance.now() - t0;
    return true;
  } catch (err) {
    if (Compute.isCancel(err)) return false;
    throw err;
  }
}

/** Search the events of a curve in the calculation thread */
async function eventsCurve(c) {
  const hl = c.cfg.hl;
  if (hl.type === 'dev' && hl.ref === 'curve' && hl.refCurveName) {
    const rc = S.curves.find((x) => x.name === hl.refCurveName);
    hl.refCurve = rc ? rc.id : null;
  }
  if (!hasHl(c) || !c.t || !c.n || (c.lazy && !c.isRange && Lazy.isEnvelope(c))) { c.hlRes = null; return true; }
  const rc = hl.type === 'dev' && hl.ref === 'curve' ? S.curves.find((x) => x.id === hl.refCurve) : null;
  try {
    c.hlRes = await Compute.run('e' + c.id, 'events', {
      t: c.t, vals: dv(c), dt: c.dt, rule: hl, ref: rc && rc.t ? { t: rc.t, v: dv(rc), dt: rc.dt } : null,
    });
    return true;
  } catch (err) {
    if (Compute.isCancel(err)) return false;
    throw err;
  }
}

/** Events of all curves – in parallel, as many as calculation threads are configured */
async function recomputeHighlightsAsync() {
  const res = await Promise.all(S.curves.map((c) => eventsCurve(c)));
  countLazyEvents();                                  // work-file curves: totals for the curve table, in the background
  return res.every(Boolean);
}

/** Work-file curves: count the events of the whole curve block by block (the chart only holds a window, whose
    events are not the curve's). The curve table shows "…" while counting, then the total. */
let lazyEvGen = 0;
async function countLazyEvents() {
  const my = ++lazyEvGen;
  for (const c of S.curves) {
    if (!c.lazy || !hasHl(c) || !c.n) { c.evTotal = null; continue; }
    const key = JSON.stringify([c.cfg.hl, c.cfg.filter, c.n, c.tmax]);
    if (c.evTotal && c.evTotal.key === key && c.evTotal.n != null) continue;
    c.evTotal = { key, n: null };
    renderLegend();
    try {
      const r = await Big.events(c, c.tmin, c.tmax, () => my !== lazyEvGen);
      if (my !== lazyEvGen || !c.evTotal || c.evTotal.key !== key) return;
      c.evTotal.n = r ? r.events.length : 0;
      c.evTotal.truncated = !!(r && r.truncated);
    } catch (err) {
      if (Compute.isCancel(err) || err.cancelled) return;
      c.evTotal = null;
    }
    renderLegend();
  }
}

async function afterCurveChange() {
  if (!(await recomputeHighlightsAsync())) return;      // a new calculation was started meanwhile
  renderLegend();
  scheduleBase();
  scheduleStats();
  updateDetailSoon();
}

/* ================================================================== dialog */
const CD = { id: null, timer: 0 };
const unitOpts = T('detail.sMinHTage');
for (const id of ['cdOutWinU', 'cdSmWinU', 'cdRefWinU', 'cdMinDurU', 'cdMergeU']) $(id).innerHTML = unitOpts;

function setDur(numId, unitId, ms) { const d = durTo(ms); $(numId).value = d.num; $(unitId).value = d.unit; }
const numStr = (x) => (x == null ? '' : String(x).replace('.', ','));

function openCurveDlg(id, focus) {
  if (!S.curves.length) { setStatus(T('calc.bitteZuerstDatenLaden')); return; }
  const c = S.curves.find((x) => x.id === id) || axisCurve() || S.curves[0];
  CD.id = c.id;
  $('cdCurve').innerHTML = S.curves.map((x) => `<option value="${x.id}">${esc(x.name)}${x.unit ? ' [' + esc(x.unit) + ']' : ''}</option>`).join('');
  loadCurveDlg(c);
  // filters and events are separate dialogs (same window, only one part visible at a time)
  const dlg = $('curveDlg'), mode = focus === 'hl' ? 'hl' : 'filter';
  dlg.dataset.mode = mode;
  $('cdTitle').textContent = mode === 'hl' ? T('detail.ereignisse') : T('detail.filter');
  if (!dlg.open) dlg.show();          // not modal: the chart stays usable (live preview)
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
  // sensible suggestions for empty fields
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
  $('cdSmWinLbl').textContent = sm === 'pt1' ? T('detail.zeitkonstante') : T('detail.fenster');
  $('cdTwoRow').hidden = sm !== 'pt1';
  for (const el of document.querySelectorAll('#cdHlBox [data-hl]')) {
    el.hidden = el.dataset.hl === 'any' ? ht === 'none' : el.dataset.hl !== ht;
  }
  for (const el of document.querySelectorAll('#cdHlBox [data-ref]')) el.hidden = el.dataset.ref !== ref;
  // info
  const fi = [];
  if (c.vf) {
    if (sm !== 'none' && sm !== 'pt1' && c.dt) {
      const ms = durFrom($('cdSmWin').value, $('cdSmWinU').value) || 0;
      fi.push(T('detail.fensterMesspunkte', { p0: Filters.points(c.dt, ms).toLocaleString(LOCALE) }));
    }
    if (c.vf.info) fi.push(c.vf.info);
    fi.push(`berechnet in ${Math.round(c._fTime || 0)} ms`);
  } else fi.push(T('detail.keinFilterAktivEs'));
  $('cdFilterInfo').textContent = fi.join(' · ');
  const r = c.hlRes;
  if (!r) $('cdHlInfo').textContent = '';
  else {
    const tot = r.events.reduce((s, e) => s + e.dur, 0), span = (c.tmax - c.tmin) || 1;
    $('cdHlInfo').textContent = T('detail.ereignisSeGesamtDer', { p0: r.events.length.toLocaleString(LOCALE), p1: r.truncated ? '+' : '', p2: fmtDur(tot), p3: (tot / span * 100).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) });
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
  try {
    await Spin.run(filterChanged ? T('detail.filterWirdBerechnet') : T('detail.ereignisseWerdenGesucht'), async () => {
      if (filterChanged && !(await filterCurve(c))) return;     // superseded by a newer input
      await afterCurveChange();
    }, c.n);
  } catch (err) { setStatus(T('detail.berechnungFehlgeschlagen') + err.message); }
  if (CD.id === c.id) updateCurveDlgVis(c);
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
  if ($('curveDlg').dataset.mode === 'hl') c.cfg = { ...c.cfg, hl: d.hl };   // only the part of this dialog
  else c.cfg = { ...c.cfg, filter: d.filter };
  if (JSON.stringify(c.cfg) === JSON.stringify(d)) delete S.settings.curveCfg[c.name];
  else S.settings.curveCfg[c.name] = c.cfg;
  saveSettings();
  await Spin.run(T('detail.wirdZurueckgesetzt'), async () => { if (await filterCurve(c)) await afterCurveChange(); }, c.n);
  loadCurveDlg(c);
};

/* ================================================================== analysis (side panel) */
const DT = { open: false, tab: 'kpi', id: null, timer: 0 };

function openDetail(id) {
  if (!S.curves.length) { setStatus(T('calc.bitteZuerstDatenLaden')); return; }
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
/** Recalculate the analysis – with a loading indicator for many values */
function updateDetailSpin() {
  const c = DT.open && S.view && S.curves.find((x) => x.id === DT.id);
  if (!c || !c.t) return;
  const { a, b } = detailRange();
  return Spin.run(T('detail.analyseWirdBerechnet'), updateDetail, ub(c.t, b) - lb(c.t, a));
}
S.listeners.push(updateDetailSoon);

function detailRange() {
  if (S.ana.on) return { a: Math.min(S.ana.a, S.ana.b), b: Math.max(S.ana.a, S.ana.b), label: T('detail.analysebereichAB') };
  return { a: S.view.t0, b: S.view.t1, label: T('detail.aktuelleAnsicht') };
}

async function updateDetail() {
  if (!DT.open || !S.view) return;
  const c0 = S.curves.find((x) => x.id === DT.id);
  if (!c0 || !c0.t) return;
  // loading bar over the analysis while values are fetched and calculated (replaced by a newer update)
  const ld = Loading.start($('dBody'));
  try { await updateDetailInner(c0); } finally { ld.done(); }
}

async function updateDetailInner(c0) {
  const { a, b, label } = detailRange();
  // work-file curves: fetch the original values of the range first (memory curves: c === c0)
  let c;
  try { c = await Lazy.rangeCurve(c0, a, b); } catch (err) {
    if (!err.tooMany) throw err;
    return bigDetail(c0, a, b, label, err);
  }
  if (!DT.open || DT.id !== c0.id) return;
  showDetailNote(null);
  // work-file curves: say how the figures were calculated (here: all values of the range loaded at once)
  const method = c0.lazy ? ` – ${T('big.fullyLoaded', { n: (ub(c.t, b) - lb(c.t, a)).toLocaleString(LOCALE) })}` : '';
  $('dRange').textContent = `${label}: ${fmtDT(a)} – ${fmtDT(b)} (${fmtDur(b - a)})${c.vf ? T('detail.gefilterteWerte') : ''}${method}`;
  const v = dv(c), lo = lb(c.t, a), hi = ub(c.t, b), tab = DT.tab;
  const needSorted = tab === 'kpi' || tab === 'hist';           // sort only when needed
  let st = null;
  if (!needSorted) { /* statistics are only needed for key figures and distribution */ }
  else if (hi - lo > 200000) {                                        // many values: in the calculation thread
    const ts = c.t.slice(lo, hi), vs = v.slice(lo, hi);
    try { st = await Compute.run('detail', 'stats', { t: ts, v: vs, withSorted: needSorted }, [ts, vs]); } catch (err) {
      if (Compute.isCancel(err)) return;
      throw err;
    }
    if (!DT.open || DT.id !== c.id || DT.tab !== tab) return;   // switched meanwhile
  } else st = Filters.stats(c.t, v, lo, hi, needSorted);
  const sorted = st ? st.sorted : null;
  if (DT.tab === 'kpi') renderKpi(c, st, sorted, lo, hi, a, b);
  if (DT.tab === 'hist') renderHist(c, st, sorted);
  if (DT.tab === 'dur') renderDuration(c, a, b);
  if (DT.tab === 'day') renderDayProfile(c, a, b);
  if (DT.tab === 'xy') {
    const sel = $('dXYCurve'), prev = sel.value;
    sel.innerHTML = S.curves.filter((x) => x.id !== c.id && x.t).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
    if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
    let other = S.curves.find((x) => x.id === +sel.value);
    try { other = await Lazy.rangeCurve(other, a, b); } catch (err) {
      if (!err.tooMany) throw err;
      $('dXYInfo').textContent = err.message; return;
    }
    renderXY(c, a, b, other);
  }
  if (DT.tab === 'ev') renderEvents(c, a, b);
  if (DT.tab === 'fft') await renderSpectrum(c, a, b);
}

/* ------------------------------------------------------------------ spectrum (FFT) */
async function spectrumData(c, a, b) {
  const v = dv(c), lo = lb(c.t, a), hi = ub(c.t, b);
  if (hi - lo < 16) return null;
  const opt = { resolution: $('dFftRes').value };
  if (hi - lo <= 200000) return Filters.spectrum(c.t, v, lo, hi, c.dt, opt);
  const ts = c.t.slice(lo, hi), vs = v.slice(lo, hi);              // many values: in the calculation thread
  return Compute.run('detail', 'spectrum', { t: ts, v: vs, dt: c.dt, opt }, [ts, vs]);
}
/** Readable period: “1 day”, “12 h”, “20 min”, “30 s” */
function fmtPeriod(ms) {
  const u = [[365.25 * D, T('detail.jahr'), T('detail.jahre')], [7 * D, T('detail.woche'), T('detail.wochen')], [D, T('detail.tag'), T('detail.tage')], [36e5, 'h', 'h'], [6e4, 'min', 'min'], [1e3, 's', 's']];
  for (const [f, one, many] of u) {
    if (ms >= f * 0.98) {
      const x = ms / f, r = x >= 10 ? Math.round(x) : Math.round(x * 10) / 10;
      return `${String(r).replace('.', ',')} ${r === 1 ? one : many}`;
    }
  }
  return `${String(Math.round(ms)).replace('.', ',')} ms`;
}
/**
 * Spectrum chart. opts: cv/w/h – draw into another canvas (report), silent – no peak table and info text,
 * sp – spectrum calculated before (very large ranges: from block means, see Big.resample), note – extra info line.
 */
async function renderSpectrum(c, a, b, opts = {}) {
  const tab = DT.tab, id = c.id, own = !opts.cv;
  let sp = opts.sp;
  if (sp === undefined) {
    try { sp = await spectrumData(c, a, b); } catch (err) { if (Compute.isCancel(err)) return; throw err; }
  }
  if (own && (!DT.open || DT.id !== id || DT.tab !== tab)) return;
  const { ctx, w, h } = prepCanvas(opts.cv || $('dFft'), opts.h || 260, opts.w || 0);
  const L = 56, R = 12, TM = 10, B = 30, pw = w - L - R, ph = h - TM - B;
  if (!sp) {
    ctx.fillStyle = '#888'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(T('detail.zuWenigeGueltigeWerte'), L + pw / 2, TM + ph / 2);
    if (!opts.silent) { $('dFftPeaks').innerHTML = ''; $('dFftInfo').textContent = ''; }
    return;
  }
  const { freq, amp, peaks } = sp, n = amp.length, log = $('dFftLog').checked;
  // X: period, logarithmic (long periods on the left). Range: longest resolvable … shortest (2 sampling steps)
  const fMin = freq[1], fMax = freq[n - 1], lf0 = Math.log10(fMin), lf1 = Math.log10(fMax);
  const xOfF = (f) => L + (Math.log10(f) - lf0) / (lf1 - lf0) * pw;
  let ymax = 0, ymin = Infinity;
  for (let k = 1; k < n; k++) { if (amp[k] > ymax) ymax = amp[k]; if (amp[k] > 0 && amp[k] < ymin) ymin = amp[k]; }
  if (!(ymax > 0)) ymax = 1;
  const yl0 = log ? Math.log10(Math.max(ymin, ymax * 1e-5)) : 0, yl1 = log ? Math.log10(ymax) + 0.1 : ymax * 1.08;
  const yOf = (val) => TM + (1 - ((log ? Math.log10(Math.max(val, 1e-300)) : val) - yl0) / (yl1 - yl0)) * ph;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  if (log) {
    for (let e = Math.ceil(yl0); e <= yl1; e++) {
      const y = Math.round(yOf(10 ** e)) + 0.5;
      ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + pw, y); ctx.stroke(); ctx.fillText(fmtTick(10 ** e), L - 4, y);
    }
  } else {
    const ys = niceStep(yl1, 5);
    for (let val = 0; val <= yl1; val += ys) {
      const y = Math.round(yOf(val)) + 0.5;
      ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + pw, y); ctx.stroke(); ctx.fillText(fmtTick(val), L - 4, y);
    }
  }
  // grid at round periods
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const marks = [365.25 * D, 30 * D, 7 * D, D, 12 * 36e5, 6 * 36e5, 36e5, 15 * 6e4, 6e4, 15e3, 1e3, 100];
  let lastX = -1e9;
  for (const ms of marks) {
    const f = 1000 / ms;
    if (f < fMin || f > fMax) continue;
    const x = Math.round(xOfF(f)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, TM); ctx.lineTo(x, TM + ph); ctx.stroke();
    if (x - lastX > 44) { ctx.fillText(fmtPeriod(ms), x, TM + ph + 6); lastX = x; }
  }
  // curve: maximum per pixel column (peaks stay visible)
  ctx.strokeStyle = c.color; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.beginPath();
  let col = -1, mx = 0, first = true;
  for (let k = 1; k < n; k++) {
    const cc = Math.round(xOfF(freq[k]));
    if (cc !== col) {
      if (col >= 0) { if (first) { ctx.moveTo(col, yOf(mx)); first = false; } else ctx.lineTo(col, yOf(mx)); }
      col = cc; mx = amp[k];
    } else if (amp[k] > mx) mx = amp[k];
  }
  if (col >= 0) ctx.lineTo(col, yOf(mx));
  ctx.stroke(); ctx.lineWidth = 1;
  // mark the peaks
  ctx.font = '600 11px "Segoe UI", system-ui, sans-serif'; ctx.textBaseline = 'bottom';
  peaks.slice(0, 3).forEach((p, i) => {
    const x = xOfF(freq[p.k]), y = yOf(p.top);
    ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
    ctx.textAlign = x > L + pw - 60 ? 'right' : x < L + 60 ? 'left' : 'center';
    ctx.fillText(`${i + 1}: ${fmtPeriod(p.period)}`, x, Math.max(TM + 12, y - 5));
  });
  if (opts.silent) return;
  const unit = c.unit ? ' ' + esc(c.unit) : '';
  $('dFftPeaks').innerHTML = peaks.length
    ? T('detail.nrPeriodendauerFrequenzAmplitude')
      + peaks.map((p, i) => `<tr><td class="l">${i + 1}</td><td class="l">${fmtPeriod(p.period)}</td><td>${fmtCalc(p.f * 3600)} /h</td><td>± ${fmtCalc(p.amp)}${unit}</td></tr>`).join('')
    : T('detail.keineAusgepraegtePeriodeGefunden');
  $('dFftInfo').innerHTML = T('detail.amplitudenspektrumWelchVerfahrenHann', { p0: sp.samples.toLocaleString(LOCALE) })
    + T('detail.imAbstandVonAbschnitten', { p0: fmtPeriod(sp.step), segs: sp.segs, total: sp.total, p3: sp.L.toLocaleString(LOCALE) })
    + T('detail.erkennbarePeriodenBis', { p0: fmtPeriod(2 * sp.step), p1: fmtPeriod(1000 / fMin) })
    + (sp.gapShare > 0.02 ? T('detail.hinweisDesBereichsSind', { p0: Math.round(sp.gapShare * 100) }) : '')
    + T('detail.amplitudenSindNaeherungen') + (opts.note ? `<br>${esc(opts.note)}` : '');
}

/** Spectrum of a very large range: block means on an even grid of at most 2^19 points (so that the analysis
    segments of 65 536 points still reach long periods such as days or weeks), then as usual */
async function bigSpectrum(c, a, b, stale, progress) {
  const g = await Big.resample(c, a, b, 1 << 19, stale, progress);
  if (!g) return { sp: null, g };
  const opt = { resolution: $('dFftRes').value };
  const sp = await Compute.run(null, 'spectrum', { t: g.t, v: g.v, dt: g.step, opt }, [g.t, g.v]);
  return { sp, g };
}
$('dFftRes').onchange = () => updateDetailSpin();
$('dFftLog').onchange = () => updateDetailSpin();

function pctl(sorted, p) {
  const n = sorted.length;
  if (!n) return NaN;
  const x = (n - 1) * p, i = Math.floor(x), f = x - i;
  return i + 1 < n ? sorted[i] + f * (sorted[i + 1] - sorted[i]) : sorted[i];
}

/** A note in place of the current tab's content (null: back to the content) */
function showDetailNote(text) {
  $('dNote').hidden = !text;
  $('dNote').textContent = text || '';
  $('dBody').classList.toggle('noted', !!text);
}

/** Range larger than the window may hold: key figures, distribution and duration curve block by block */
let bigGen = 0;
async function bigDetail(c0, a, b, label, err) {
  const tab = DT.tab, my = ++bigGen;
  const head = `${label}: ${fmtDT(a)} – ${fmtDT(b)} (${fmtDur(b - a)})`;
  if (tab === 'day' || tab === 'fft') {           // day profile and spectrum: also block by block
    showDetailNote(null);
    const stale2 = () => my !== bigGen || !DT.open || DT.id !== c0.id || DT.tab !== tab;
    const ld = Loading.start($('dBody'));
    const prog = (d, n) => { if (!stale2()) { const p = Math.min(99, Math.round(d / n * 100)); ld.progress(p); $('dRange').textContent = `${head} – ${T('big.calculating', { p })}`; } };
    try {
      if (tab === 'day') {
        const pre = await Big.dayProfile(c0, a, b, parseClock($('dDayStart').value), stale2, prog);
        if (stale2()) return;
        renderDayProfile(c0, a, b, { pre: pre || { sum: [], cnt: [], mn: [], mx: [] } });
        $('dRange').textContent = `${head} – ${T('big.blockwiseN', { blocks: pre ? pre.blocks.toLocaleString(LOCALE) : '–' })}`;
      } else {
        const { sp, g } = await bigSpectrum(c0, a, b, stale2, prog);
        if (stale2()) return;
        await renderSpectrum(c0, a, b, { sp, note: g ? T('big.fftNote', { step: fmtPeriod(g.step) }) : '' });
        $('dRange').textContent = `${head} – ${T('big.blockwiseN', { blocks: g ? g.blocks.toLocaleString(LOCALE) : '–' })}`;
      }
    } catch (e) {
      if (Compute.isCancel(e) || e.cancelled) return;
      throw e;
    } finally { if (!stale2()) ld.done(); }
    return;
  }
  if (tab !== 'kpi' && tab !== 'hist' && tab !== 'dur' && tab !== 'ev') {
    // this evaluation needs all values at once: say so in the tab itself, not only in the range line
    $('dRange').textContent = `${head} – ${T('big.tooLargeShort')}`;
    const mio = (x) => (x / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
    showDetailNote(T('big.tabNote', { count: mio(err.count), limit: mio(err.limit) }));
    return;
  }
  showDetailNote(null);
  const stale = () => my !== bigGen || !DT.open || DT.id !== c0.id || DT.tab !== tab;
  $('dRange').textContent = `${head} – ${T('big.calculating', { p: 0 })}`;
  let st;
  const ld = Loading.start($('dBody'));              // loading bar over the old content, with the percentage
  try {
    st = await Big.cachedStats(c0, a, b, stale, (d, n) => {
      if (stale()) return;
      const p = Math.min(99, Math.round(d / n * 100));
      $('dRange').textContent = `${head} – ${T('big.calculating', { p })}`;
      ld.progress(p);
    });
  } catch (e) {
    if (Compute.isCancel(e) || e.cancelled) return;
    throw e;
  } finally { if (!stale()) ld.done(); }
  if (stale()) return;
  $('dRange').textContent = `${head}${filterCfgOn(c0) ? T('detail.gefilterteWerte') : ''} – ${T('big.blockwiseN', { blocks: st ? st.blocks.toLocaleString(LOCALE) : '–' })}`;
  if (tab === 'kpi') renderKpi(c0, st, null, 0, 0, a, b);
  if (tab === 'hist') renderHist(c0, st, null);
  if (tab === 'dur') renderDuration(c0, a, b, $('dDur'), 0, 260, st ? st.dur : null);
  if (tab === 'ev') {                              // event list of the whole range, found block by block
    const pc = Object.create(c0);
    pc.hlRes = st ? st.ev || null : null;
    renderEvents(pc, a, b);
  }
}
const filterCfgOn = (c) => { const f = c.cfg && c.cfg.filter; return !!(f && ((f.outlier && f.outlier.on) || (f.smooth && f.smooth.type !== 'none'))); };

/** Explanations of the key figures (tooltip on the label) */
const KPI_TIPS = {
  'Anzahl Werte': T('detail.messwerteImGewaehltenBereich'),
  'Minimum': T('detail.kleinsterWertImBereich'),
  'Maximum': T('detail.groessterWertImBereich'),
  'Spannweite': T('detail.maximumMinusMinimum'),
  'Mittelwert': T('detail.arithmetischerMittelwertSummeAller'),
  'Zeitgew. Mittelwert': T('detail.jederWertZaehltSo'),
  'Median': T('detail.mittlererWertDerSortierten'),
  'Standardabweichung': T('detail.typischeAbweichungDerWerte'),
  'Variationskoeffizient': T('detail.standardabweichungImVerhaeltnisZum'),
  'Perzentile P5 / P25 / P75 / P95': T('detail.unterP5Liegen5'),
  'Interquartilsabstand': T('detail.p75MinusP25Bereich'),
  'Start- / Endwert / Δ': T('detail.ersterUndLetzterWert'),
  'Integral über die Zeit': T('detail.flaecheUnterDerKurve'),
  'Abgedeckte Zeit': T('detail.zeitZwischenDemErsten'),
  'Ereignisse': T('detail.anzahlUndGesamtdauerDer'),
};

function renderKpi(c, st, sorted, lo, hi, a, b) {
  const u = c.unit ? ' ' + esc(c.unit) : '';
  const rows = [];
  if (!st) { $('dKpi').innerHTML = T('detail.keineWerteImBereich2'); return; }
  let integ = 0, covered = 0;
  if (st.big) ({ integ, covered } = st);                        // calculated block by block
  else {
    for (let i = lo + 1; i < hi; i++) integ += (dv(c)[i] + dv(c)[i - 1]) / 2 * (c.t[i] - c.t[i - 1]);
    covered = hi - lo > 1 ? c.t[hi - 1] - c.t[lo] : 0;
  }
  const pc = (p) => (st.big ? st.pct.get(p) : pctl(sorted, p));
  const expected = c.dt ? Math.floor((b - a) / c.dt) + 1 : null;
  rows.push([T('detail.anzahlWerte'), st.n.toLocaleString(LOCALE) + (expected ? T('detail.erwartetVerfuegbarkeit', { p0: expected.toLocaleString(LOCALE), p1: Math.min(100, st.n / expected * 100).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) }) : '')]);
  rows.push([T('detail.minimum'), `${fmtNum(st.mn)}${u} <span class="muted">am ${fmtDT(st.mnT)}</span>`]);
  rows.push([T('detail.maximum'), `${fmtNum(st.mx)}${u} <span class="muted">am ${fmtDT(st.mxT)}</span>`]);
  rows.push([T('detail.spannweite'), fmtNum(st.range) + u]);
  rows.push([T('detail.mittelwert'), fmtCalc(st.mean) + u]);
  rows.push([T('detail.zeitgewMittelwert'), fmtCalc(st.tw) + u]);
  rows.push([T('detail.median'), fmtCalc(st.median) + u]);
  rows.push([T('detail.standardabweichung'), fmtCalc(st.std) + u]);
  rows.push([T('detail.variationskoeffizient'), st.mean ? fmtCalc(st.std / Math.abs(st.mean) * 100) + ' %' : '–']);
  rows.push([T('detail.perzentileP5P25P75'), [0.05, 0.25, 0.75, 0.95].map((p) => fmtCalc(pc(p))).join(' / ') + u]);
  rows.push([T('detail.interquartilsabstand'), fmtCalc(pc(0.75) - pc(0.25)) + u]);
  rows.push([T('detail.startEndwert'), `${fmtNum(st.first)} / ${fmtNum(st.last)} / ${fmtNum(st.delta)}${u}`]);
  const iu = !c.unit ? '' : /\/h$/.test(c.unit) ? c.unit.replace(/\/h$/, '') : /\/d$/.test(c.unit) ? '' : c.unit + '·h';
  rows.push([T('detail.integralUeberDieZeit'), fmtCalc(/\/d$/.test(c.unit || '') ? integ / D : integ / 36e5) + (iu ? ' ' + esc(iu) : (c.unit ? ' ' + esc(c.unit.replace(/\/d$/, '')) : T('detail.wertH')))
    + T('detail.zBDurchflussM')]);
  rows.push([T('detail.abgedeckteZeit'), fmtDur(covered)]);
  if (st.big) rows.push([T('big.method'), T('big.methodText', { blocks: st.blocks.toLocaleString(LOCALE) })]);
  const hr = st.big ? st.ev : c.hlRes;             // large ranges: events found block by block
  if (hr) {
    const evs = hr.events.filter((e) => e.t1 >= a && e.t0 <= b);
    const tot = evs.reduce((s, e) => s + Math.min(e.t1 + (c.dt || 0), b) - Math.max(e.t0, a), 0);
    rows.push([T('detail.ereignisse'), T('detail.ereignisSeDerZeit', { p0: evs.length, p1: fmtDur(tot), p2: (tot / (b - a) * 100).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) })]);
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

/** Classes of the distribution chart for n values between lo and hi (also used block by block, see Big) */
function histBins(n, lo, hi) {
  const step = hi > lo ? niceStep(hi - lo, Math.min(40, Math.max(8, Math.round(Math.sqrt(n))))) : 1;
  const b0 = Math.floor(lo / step) * step, nb = Math.max(1, Math.ceil((hi - b0) / step + 1e-9) || 1);
  return { step, b0, nb };
}

/** Distribution chart: from the sorted values, or from classes counted block by block (st.hist, large ranges) */
function renderHist(c, st, sorted, cv = $('dHist'), wO = 0, hO = 260, silent = false) {
  const { ctx, w, h } = prepCanvas(cv, hO, wO);
  const n = sorted ? sorted.length : st && st.hist ? st.n : 0;
  if (!n) { if (!silent) $('dHistInfo').textContent = T('detail.keineWerteImBereich'); return; }
  let step, b0, nb, counts;
  if (sorted) {
    ({ step, b0, nb } = histBins(n, sorted[0], sorted[n - 1]));
    counts = new Array(nb).fill(0);
    for (let i = 0; i < n; i++) counts[Math.min(nb - 1, Math.floor((sorted[i] - b0) / step))]++;
  } else ({ step, b0, nb, counts } = st.hist);
  let maxC = 0;
  for (const k of counts) if (k > maxC) maxC = k;
  const L = 44, R = 10, TM = 10, B = 34, pw = w - L - R, ph = h - TM - B;
  const xv = (val) => L + (val - b0) / (nb * step) * pw;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const yStep = niceStep(maxC / n * 100, 4);
  for (let p = 0; p <= maxC / n * 100 + 1e-9; p += yStep) {
    const y = TM + ph - p / (maxC / n * 100) * ph;
    ctx.beginPath(); ctx.moveTo(L, y + 0.5); ctx.lineTo(L + pw, y + 0.5); ctx.stroke();
    ctx.fillText(fmtTick(p) + ' %', L - 4, y);
  }
  ctx.fillStyle = c.color;
  const bw = pw / nb;
  counts.forEach((k, i) => {
    if (!k) return;
    const bh = k / maxC * ph;
    ctx.fillRect(L + i * bw + 1, TM + ph - bh, Math.max(1, bw - 2), bh);
  });
  ctx.fillStyle = '#444'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const xs = niceStep(nb * step, Math.max(2, pw / 70));
  for (let x = Math.ceil(b0 / xs) * xs; x <= b0 + nb * step + 1e-9; x += xs) ctx.fillText(fmtTick(x), xv(x), TM + ph + 6);
  const vline = (val, dash, col) => {
    ctx.strokeStyle = col; ctx.setLineDash(dash); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(Math.round(xv(val)) + 0.5, TM); ctx.lineTo(Math.round(xv(val)) + 0.5, TM + ph); ctx.stroke();
    ctx.setLineDash([]); ctx.lineWidth = 1;
  };
  vline(st.mean, [], '#111');
  vline(st.median, [4, 3], '#111');
  const band = c.hlRes && c.hlRes.band;
  if (band && band.kind === 'const') for (const val of [band.hi, band.lo]) if (val != null && val >= b0 && val <= b0 + nb * step) vline(val, [2, 2], c.cfg.hl.color);
  if (!silent) $('dHistInfo').textContent = T('detail.klassenDurchgezogenMittelwertGestrichelt', { nb, p1: fmtNum(step), p2: c.unit ? ' ' + c.unit : '', p3: fmtCalc(st.mean), p4: fmtNum(st.median), p5: n.toLocaleString(LOCALE) });
}

/** Duration curve, time-weighted: every value counts until the next one arrives.
 *  Instead of sorting all values (slow and memory-hungry for millions of values) the time shares are
 *  sorted into fine value classes – effort O(n), drawn pixel-exact. Invalid values (NaN/∞) do not count. */
function durationData(c, a, b, nb = 4096) {
  const t = c.t, v = dv(c), lo = lb(t, a), hi = ub(t, b);
  if (hi - lo <= 0) return null;
  let vmin = Infinity, vmax = -Infinity;
  for (let i = lo; i < hi; i++) { const x = v[i]; if (x < vmin) vmin = x; if (x > vmax) vmax = x; }   // NaN drops out here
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

function renderDuration(c, a, b, cv = $('dDur'), wO = 0, hO = 260, pre = undefined) {
  const { ctx, w, h } = prepCanvas(cv, hO, wO);
  const dd = pre !== undefined ? pre : durationData(c, a, b);     // pre: calculated block by block (large ranges)
  const L = 52, R = 12, TM = 10, B = 30, pw = w - L - R, ph = h - TM - B;
  if (!dd) {
    ctx.fillStyle = '#888'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(T('detail.keineGueltigenWerteIm'), L + pw / 2, TM + ph / 2);
    return;
  }
  const { w: wt, bmin, bmax, tot, vmin, vmax } = dd;
  const r = padRange(vmin, vmax);
  const yv = (val) => TM + (1 - (val - r.min) / (r.max - r.min)) * ph;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  const ys = niceStep(r.max - r.min, 5);
  for (let val = Math.ceil(r.min / ys) * ys; val <= r.max; val += ys) {
    ctx.beginPath(); ctx.moveTo(L, Math.round(yv(val)) + 0.5); ctx.lineTo(L + pw, Math.round(yv(val)) + 0.5); ctx.stroke();
    ctx.fillText(fmtTick(val), L - 4, yv(val));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let p = 0; p <= 100; p += 25) {
    const x = L + p / 100 * pw;
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, TM); ctx.lineTo(Math.round(x) + 0.5, TM + ph); ctx.stroke();
    ctx.fillText(p + ' %', x, TM + ph + 6);
  }
  ctx.strokeStyle = c.color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath();
  let acc = 0, first = true;
  for (let k = wt.length - 1; k >= 0; k--) {          // from the largest to the smallest value
    if (!wt[k]) continue;
    const x0 = L + acc / tot * pw; acc += wt[k];
    const x1 = L + acc / tot * pw;
    if (first) { ctx.moveTo(x0, yv(bmax[k])); first = false; } else ctx.lineTo(x0, yv(bmax[k]));
    ctx.lineTo(x1, yv(bmin[k]));
  }
  ctx.stroke(); ctx.lineWidth = 1;
}

/** Daily profile: all days on top of each other, mean profile with min/max band */
/**
 * Day profile: all days of the range laid over each other (mean line, min/max band, single days faint).
 * opts: cv/w/h – draw into another canvas (report); silent – no info line; off – start of the day [ms];
 *       pre – slots calculated block by block (Big.dayProfile, very large ranges: no single days).
 */
function renderDayProfile(c, a, b, opts = {}) {
  const { ctx, w, h } = prepCanvas(opts.cv || $('dDay'), opts.h || 300, opts.w || 0);
  const info = (text) => { if (!opts.silent) $('dDayInfo').textContent = text; };
  const off = opts.off ?? parseClock($('dDayStart').value);
  const bins = 96, bw = D / bins;                       // 15-minute grid
  let sum, cnt, mn, mx, gmin = Infinity, gmax = -Infinity;
  const pre = opts.pre;
  const t = pre ? null : c.t, v = pre ? null : dv(c), lo = pre ? 0 : lb(t, a), hi = pre ? 0 : ub(t, b);
  if (pre) {
    ({ sum, cnt, mn, mx } = pre);
    for (let k = 0; k < bins; k++) if (cnt[k]) { if (mn[k] < gmin) gmin = mn[k]; if (mx[k] > gmax) gmax = mx[k]; }
    if (!(gmax >= gmin)) { info(T('detail.zuWenigeWerteIm')); return; }
  } else {
    if (hi - lo < 2) { info(T('detail.zuWenigeWerteIm')); return; }
    sum = new Float64Array(bins); cnt = new Uint32Array(bins); mn = new Float64Array(bins).fill(Infinity); mx = new Float64Array(bins).fill(-Infinity);
    for (let i = lo; i < hi; i++) {
      const tod = (((t[i] - off) % D) + D) % D, k = Math.min(bins - 1, Math.floor(tod / bw)), x = v[i];
      sum[k] += x; cnt[k]++; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x;
      if (x < gmin) gmin = x; if (x > gmax) gmax = x;
    }
  }
  const r = padRange(gmin, gmax);
  const L = 52, R = 12, TM = 10, B = 30, pw = w - L - R, ph = h - TM - B;
  const xOfTod = (tod) => L + tod / D * pw, yv = (val) => TM + (1 - (val - r.min) / (r.max - r.min)) * ph;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  const ys = niceStep(r.max - r.min, 5);
  for (let val = Math.ceil(r.min / ys) * ys; val <= r.max; val += ys) {
    ctx.beginPath(); ctx.moveTo(L, Math.round(yv(val)) + 0.5); ctx.lineTo(L + pw, Math.round(yv(val)) + 0.5); ctx.stroke();
    ctx.fillText(fmtTick(val), L - 4, yv(val));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let hh = 0; hh <= 24; hh += 3) {
    const x = xOfTod(hh * 36e5);
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, TM); ctx.lineTo(Math.round(x) + 0.5, TM + ph); ctx.stroke();
    ctx.fillText(fmtClock(off + hh * 36e5).slice(0, 5), x, TM + ph + 6);
  }
  // single days (faint) – not for block-wise results (the values of each day are not at hand)
  const days = Math.ceil((b - a) / D);
  ctx.strokeStyle = 'rgba(0,0,0,0.10)'; ctx.lineWidth = 1;
  const gap = c.dt ? c.dt * 10 : Infinity;
  let drawn = 0;
  for (let d0 = Math.floor((a - off) / D) * D + off; !pre && d0 < b && drawn < 400; d0 += D, drawn++) {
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
  // min/max band + mean
  ctx.fillStyle = rgba(c.color, 0.18); ctx.beginPath();
  let started = false;
  for (let k = 0; k < bins; k++) { if (!cnt[k]) continue; const x = xOfTod((k + 0.5) * bw); if (!started) { ctx.moveTo(x, yv(mx[k])); started = true; } else ctx.lineTo(x, yv(mx[k])); }
  for (let k = bins - 1; k >= 0; k--) { if (!cnt[k]) continue; ctx.lineTo(xOfTod((k + 0.5) * bw), yv(mn[k])); }
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = c.color; ctx.lineWidth = 2.4; ctx.beginPath(); started = false;
  for (let k = 0; k < bins; k++) { if (!cnt[k]) continue; const x = xOfTod((k + 0.5) * bw), y = yv(sum[k] / cnt[k]); if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y); }
  ctx.stroke(); ctx.lineWidth = 1;
  info(pre ? T('big.dayInfo', { days: days.toLocaleString(LOCALE) }) : T('detail.tagEUebereinandergelegtGrau', { p0: Math.min(days, 400) }));
}

/** XY chart of two curves with regression line */
function renderXY(c, a, b, otherCurve, opts = {}) {
  // opts: cv/w/h – draw into another canvas (report), silent – no info text below the chart
  const { ctx, w, h } = prepCanvas(opts.cv || $('dXY'), opts.h || 320, opts.w || 0);
  const infoEl = opts.silent ? { set textContent(x) { /* report: no info line */ }, set innerHTML(x) { /* idem */ } } : $('dXYInfo');
  const other = otherCurve || S.curves.find((x) => x.id === +$('dXYCurve').value);
  if (!other || other.id === c.id) { infoEl.textContent = T('detail.bitteEineZweiteKurve'); return; }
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
  if (n < 3) { infoEl.textContent = T('detail.zuWenigeGemeinsameWerte'); return; }
  const rx = padRange(xmin, xmax), ry = padRange(ymin, ymax);
  const L = 56, R = 12, TM = 10, B = 34, pw = w - L - R, ph = h - TM - B;
  const X = (x) => L + (x - rx.min) / (rx.max - rx.min) * pw, Y = (y) => TM + (1 - (y - ry.min) / (ry.max - ry.min)) * ph;
  ctx.strokeStyle = '#ececec'; ctx.fillStyle = '#666'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const sY = niceStep(ry.max - ry.min, 5), sX = niceStep(rx.max - rx.min, Math.max(2, pw / 80));
  for (let y = Math.ceil(ry.min / sY) * sY; y <= ry.max; y += sY) { ctx.beginPath(); ctx.moveTo(L, Math.round(Y(y)) + 0.5); ctx.lineTo(L + pw, Math.round(Y(y)) + 0.5); ctx.stroke(); ctx.fillText(fmtTick(y), L - 4, Y(y)); }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let x = Math.ceil(rx.min / sX) * sX; x <= rx.max; x += sX) { ctx.beginPath(); ctx.moveTo(Math.round(X(x)) + 0.5, TM); ctx.lineTo(Math.round(X(x)) + 0.5, TM + ph); ctx.stroke(); ctx.fillText(fmtTick(x), X(x), TM + ph + 6); }
  ctx.fillStyle = rgba(c.color, n > 5000 ? 0.15 : 0.45);
  const step = Math.max(1, Math.floor(xs.length / 30000));
  for (let i = 0; i < xs.length; i += step) { const y = ys[i]; if (y !== y) continue; ctx.fillRect(X(xs[i]) - 1.5, Y(y) - 1.5, 3, 3); }
  const den = n * sxx - sx * sx, slope = den ? (n * sxy - sx * sy) / den : 0, icpt = (sy - slope * sx) / n;
  const rr = Math.sqrt(Math.max(0, (n * sxx - sx * sx) * (n * syy - sy * sy)));
  const r2 = rr ? Math.pow((n * sxy - sx * sy) / rr, 2) : 0;
  ctx.save(); ctx.beginPath(); ctx.rect(L, TM, pw, ph); ctx.clip();
  ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
  ctx.beginPath(); ctx.moveTo(X(rx.min), Y(icpt + slope * rx.min)); ctx.lineTo(X(rx.max), Y(icpt + slope * rx.max)); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#444'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(`X: ${c.name}${c.unit ? ' [' + c.unit + ']' : ''}`, L + pw / 2, h - 1);
  infoEl.innerHTML = T('detail.yWertepaareAusgleichsgeradeY', { p0: esc(other.name), p1: n.toLocaleString(LOCALE), p2: fmtCalc(slope), p3: icpt < 0 ? '−' : '+', p4: fmtNum(Math.abs(icpt)), p5: fmtNum(r2) })
    + T('detail.1PerfekterLinearerZusammenhang');
}
function resampleDisplay(c, ts) {
  return Formula.resample ? Formula.resample({ ...c, v: dv(c) }, ts) : new Float64Array(ts.length).fill(NaN);
}

function renderEvents(c, a, b) {
  if (!c.hlRes) {
    $('dEvSum').innerHTML = T('detail.fuerDieseKurveIst');
    $('dEvSetup').onclick = () => openCurveDlg(c.id, 'hl');
    $('dEv').innerHTML = '';
    return;
  }
  if (!S.ana.on) { a = -Infinity; b = Infinity; }     // without analysis range: all events
  const all = c.hlRes.events, idx = [];
  DT.evList = all;                                  // the list shown (range values or block-wise), for the click below
  for (let i = 0; i < all.length; i++) if (all[i].t1 >= a && all[i].t0 <= b) idx.push(i);
  const evs = idx.map((i) => all[i]);
  const tot = evs.reduce((s, e) => s + e.dur, 0), longest = evs.reduce((m, e) => (e.dur > m ? e.dur : m), 0);
  $('dEvSum').innerHTML = T('detail.ereignisSeGesamtLaengstes', { p0: evs.length.toLocaleString(LOCALE), p1: S.ana.on ? T('detail.imAnalysebereich') : T('detail.inAllenDaten'), p2: fmtDur(tot), p3: fmtDur(longest) });
  const u = c.unit ? ' ' + esc(c.unit) : '';
  $('dEv').innerHTML = T('detail.beginnEndeDauerExtrem')
    + evs.slice(0, 2000).map((e, i) => `<tr data-i="${idx[i]}"${idx[i] === DT.selEv ? ' class="sel"' : ''}><td>${i + 1}</td><td class="l">${fmtDT(e.t0)}</td><td class="l">${fmtDate(e.t1) === fmtDate(e.t0) ? fmtClock(e.t1) : fmtDT(e.t1)}</td><td>${fmtDurShort(e.dur)}</td><td>${fmtNum(e.ext)}${u}</td></tr>`).join('')
    + '</tbody>' + (evs.length > 2000 ? T('detail.nurDieErsten2000') : '');
}

$('dEv').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const c = S.curves.find((x) => x.id === DT.id), ev = (DT.evList || (c.hlRes && c.hlRes.events) || [])[+tr.dataset.i];
  if (!ev) return;
  const padT = Math.max((ev.t1 - ev.t0) * 0.6, (c.dt || 6e4) * 20);
  pushHist(true);
  DT.selEv = +tr.dataset.i;
  S.pinT = ev.extT;
  Motion.glide(ev.t0 - padT, ev.t1 + padT);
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
  if (ms < D) return (ms / 36e5).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + ' h';
  return (ms / D).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + T('detail.dayAbbr');
}

$('dDayStart').addEventListener('change', updateDetail);
$('dXYCurve').addEventListener('change', updateDetail);
