// SPDX-License-Identifier: MIT
/* SeriesTrace – PDF report (HTML page that Edge/Chrome prints to PDF in the background) */
'use strict';

const REPORT_DEFAULTS = {
  title: T('report.auswertung'), subtitle: '', author: '', range: 'view', orient: 'portrait',
  chart: true, kpi: true, events: true, table: false, tableIv: '1d', note: '',
  xMin: false, xMax: false, xCount: false, xAvail: false, hint: true,       // columns of the interval table
  hist: false, dur: false, day: false, fft: false, xy: false,               // analysis per curve
};
const RP_ANA = new Map();                         // per curve: day profile / spectrum calculated beforehand

function reportCfg() {
  return {
    title: $('rpTitle').value.trim() || T('report.auswertung'), subtitle: $('rpSub').value.trim(), author: $('rpAuthor').value.trim(),
    range: $('rpRange').value, orient: $('rpOrient').value,
    chart: $('rpChart').checked, kpi: $('rpKpi').checked, events: $('rpEvents').checked,
    table: $('rpTable').checked, tableIv: $('rpTableIv').value,
    xMin: $('rpXMin').checked, xMax: $('rpXMax').checked, xCount: $('rpXCount').checked, xAvail: $('rpXAvail').checked,
    hint: $('rpHint').checked,
    hist: $('rpHist').checked, dur: $('rpDur').checked, day: $('rpDay').checked, fft: $('rpFft').checked, xy: $('rpXY').checked,
    note: $('rpNote').value,
  };
}

function openReport() {
  if (!S.curves.length || !S.view) { setStatus(T('calc.bitteZuerstDatenLaden')); return; }
  const p = { ...REPORT_DEFAULTS, ...(S.settings.report || {}) };
  if (S.settings.report && S.settings.report.graphs && !('hist' in S.settings.report)) p.hist = p.dur = true;   // setting of 3.8 and earlier
  $('rpTitle').value = p.title; $('rpSub').value = p.subtitle; $('rpAuthor').value = p.author;
  $('rpRange').value = S.ana.on ? 'ana' : 'view';
  $('rpRange').querySelector('[value=ana]').disabled = !S.ana.on;
  $('rpOrient').value = p.orient;
  $('rpChart').checked = p.chart; $('rpKpi').checked = p.kpi; $('rpEvents').checked = p.events;
  $('rpTable').checked = p.table; $('rpTableIv').value = p.tableIv;
  $('rpXMin').checked = p.xMin; $('rpXMax').checked = p.xMax; $('rpXCount').checked = p.xCount; $('rpXAvail').checked = p.xAvail;
  $('rpHint').checked = p.hint;
  for (const k of ['hist', 'dur', 'day', 'fft', 'xy']) $('rp' + { hist: 'Hist', dur: 'Dur', day: 'Day', fft: 'Fft', xy: 'XY' }[k]).checked = !!p[k];
  $('rpNote').value = p.note;
  $('rpEventsRow').classList.toggle('dis', !S.curves.some((c) => hasHl(c) && c.visible));
  $('reportDlg').showModal();
  updateReportPreview();
}

let rpTimer = 0, rpGen = 0;
function updateReportPreviewSoon() { clearTimeout(rpTimer); rpTimer = setTimeout(updateReportPreview, 350); }
/** Build the preview. Every change starts a new one; a preview that is overtaken before its turn is skipped,
    and a loading bar shows over the old preview until the new one is there. */
async function updateReportPreview() {
  const cfg = reportCfg(), my = ++rpGen;
  $('rpTableIvRow').hidden = !cfg.table;
  const ld = Loading.start($('rpPrev'), { label: T('report.previewBuilding') });
  try {
    const html = await Lazy.exclusive(async () => {
      if (my !== rpGen) return null;               // overtaken by a newer preview
      await prepareReportData(cfg);
      return my === rpGen ? buildReportHTML(cfg) : null;
    });
    if (html == null || my !== rpGen) return;
    $('rpFrame').srcdoc = html;
    $('rpMsg').textContent = '';
  } catch (e) {
    if (my !== rpGen) return;
    $('rpMsg').textContent = e.message;
    // no outdated preview next to an error: show the message in the preview too
    $('rpFrame').srcdoc = `<body style="font:14px system-ui;color:#a00;padding:24px">${esc(e.message)}</body>`;
  } finally { if (my === rpGen) ld.done(); }
}

/** Settings of the interval table in the report (one group of curves) */
function reportTableCfg(cfg, group, a, b) {
  const ex = S.settings.export || {};
  return {
    from: a, to: b - 1000, iv: cfg.tableIv, curves: group.map((c) => ({ id: c.id, fn: aggOf(c) })),
    dayOff: parseClock(ex.dayStart || '00:00:00'), weekStart: ex.weekStart ?? 1, yearStart: ex.yearStart ?? 0,
    // extra columns as chosen in the report; thresholds (availability, frozen values, 0/1) as in the CSV export
    xMin: !!cfg.xMin, xMax: !!cfg.xMax, xCount: !!cfg.xCount, xAvail: !!cfg.xAvail, hint: cfg.hint !== false,
    minAvail: ex.minAvail ?? 80, blankLow: !!ex.blankLow,
    frozen: (ex.frozen ?? 60) * 6e4, thr: ex.thr ?? 0.5, complete: false, empty: true, filtered: true,
  };
}
const RP_TABLES = new Map();

/** Events of a curve in the report range: work-file curves use the range values (or block-wise results), never
    the window on screen, which may cover another time range */
function eventsOf(c) {
  if (Lazy.isBig(c)) { const st = Lazy.bigStats(c); return (st && st.ev) || null; }
  return Lazy.pick(c).hlRes || null;
}                      // interval tables of large ranges, calculated part by part

/** XY partner of a curve in the report: the curve chosen in the analysis, if visible, otherwise the next visible one */
function xyPartner(c, vis) {
  const sel = S.curves.find((x) => x.id === +$('dXYCurve').value);
  if (sel && sel.id !== c.id && vis.includes(sel)) return sel;
  const i = vis.indexOf(c);
  return vis.length > 1 ? vis[(i + 1) % vis.length] : null;
}

/** Work-file curves: fetch original values (tables, statistics) and chart windows of the report range.
    Spectra and (for very large ranges) day profiles are calculated here, as they take a moment. */
async function prepareReportData(cfg) {
  RP_TABLES.clear();
  RP_ANA.clear();
  await prepareLazyReportData(cfg);
  if (!cfg.day && !cfg.fft) return;
  const { a, b } = rangeOf(cfg);
  for (const c0 of visCurves().slice(0, 12)) {
    const big = Lazy.isBig(c0), entry = {};
    if (cfg.day && big) entry.day = await Big.dayProfile(c0, a, b, parseClock($('dDayStart').value));
    if (cfg.fft) {
      if (big) entry.fft = (await bigSpectrum(c0, a, b)).sp;
      else entry.fft = await spectrumData(Lazy.pick(c0), a, b);
    }
    RP_ANA.set(c0.id, entry);
  }
}

async function prepareLazyReportData(cfg) {
  if (!Lazy.any()) return;
  const { a, b } = rangeOf(cfg), vis = visCurves();
  const ex = S.settings.export || {}, pad = exportPad({ frozen: (ex.frozen ?? 60) * 6e4 }, vis);
  await Lazy.prepare(vis, a - pad, b + pad, true);
  // ranges too large to load: key figures, distribution and duration curve block by block
  for (const c of vis.filter((x) => Lazy.isBig(x))) Lazy.setBig(c.id, await Big.cachedStats(c, a, b));
  if (cfg.table && vis.some((x) => Lazy.isBig(x))) {
    const per = cfg.orient === 'landscape' ? 7 : 4;
    const keep = new Map(vis.filter((x) => Lazy.isBig(x)).map((x) => [x.id, Lazy.bigStats(x)]));
    for (let g = 0; g < vis.length; g += per) {
      const group = vis.slice(g, g + per);
      if (!group.some((x) => keep.has(x.id))) continue;
      const rows = [];
      let first = null;
      for await (const tbl of tableChunks(reportTableCfg(cfg, group, a, b))) {
        if (!tbl.ok) continue;
        first = first || tbl;
        rows.push(...tbl.rows.slice(0, 401 - rows.length));
        if (rows.length > 400) break;
      }
      if (first) RP_TABLES.set(g, { ...first, rows });
    }
    // tableChunks() replaced the prepared ranges: fetch them again for the rest of the report
    await Lazy.prepare(vis, a - pad, b + pad, true);
    for (const [id, st] of keep) Lazy.setBig(id, st);
  }
  await Lazy.prepareChart(vis, a, b, 3000);
}

/** Draw the chart at a fixed size and return it as an image */
function renderChartImage(view, w, h, scale) {
  const keep = { size: S.size, plot: S.plot, view: S.view, ana: S.ana.on, hoverX: S.hoverX, pinT: S.pinT };
  S.size = { w, h, dpr: scale };
  S.plot = { x: 72, y: 26, w: w - 72 - 18, h: h - 26 - 40 };
  S.view = { ...view }; S.ana.on = false; S.hoverX = null; S.pinT = null;
  for (const c of [cBase, cOver]) { c.width = Math.round(w * scale); c.height = Math.round(h * scale); }
  Lazy.withChartWindows(drawBase);
  const out = document.createElement('canvas');
  out.width = cBase.width; out.height = cBase.height;
  out.getContext('2d').drawImage(cBase, 0, 0);
  const url = out.toDataURL('image/png');
  Object.assign(S, { size: keep.size, plot: keep.plot, view: keep.view, hoverX: keep.hoverX, pinT: keep.pinT });
  S.ana.on = keep.ana;
  resize();
  return url;
}

function rangeOf(cfg) {
  if (cfg.range === 'ana' && S.ana.on) return { a: Math.min(S.ana.a, S.ana.b), b: Math.max(S.ana.a, S.ana.b), label: T('report.analysebereich') };
  return { a: S.view.t0, b: S.view.t1, label: T('report.ansicht') };
}

function buildReportHTML(cfg) {
  const vis = visCurves();
  if (!vis.length) throw new Error(T('report.keineSichtbareKurveBitte'));
  const { a, b, label } = rangeOf(cfg);
  const land = cfg.orient === 'landscape';
  const contentW = land ? 1000 : 700;                          // CSS pixels on A4
  const parts = [];
  const filtered = vis.filter((c) => c.vf);
  const now = Date.now() - new Date().getTimezoneOffset() * 6e4;   // local time as "naive" time

  // header
  parts.push(T('report.seriestraceBerichtZeitraumDatenquelle', { p0: esc(cfg.title), p1: cfg.subtitle ? `<div class="sub">${esc(cfg.subtitle)}</div>` : '', p2: fmtDT(a), p3: fmtDT(b), p4: fmtDur(b - a), label, p6: esc(S.settings.lastFolder || ''), p7: S.files.filter((f) => !f.excluded).length, p8: vis.length, p9: S.curves.length, p10: fmtDT(now, false).slice(0, 16), p11: cfg.author ? ' · ' + esc(cfg.author) : '', p12: filtered.length ? T('report.hinweisGefiltertDargestellt', { p0: filtered.map((c) => esc(c.name)).join(', ') }) : '' }));

  // chart + legend
  if (cfg.chart) {
    const h = land ? 340 : 400;
    const img = renderChartImage({ t0: a, t1: b }, contentW, h, 2.2);
    parts.push(T('report.verlauf', { img, p1: vis.map((c) => `<span><i style="background:${c.color}"></i>${esc(c.name)}${c.unit ? ` [${esc(c.unit)}]` : ''}${c.vf ? ' (gefiltert)' : ''}</span>`).join('') }));
  }

  // key figures
  if (cfg.kpi) {
    const rows = vis.map((c) => {
      const st = calcStats(c, a, b);
      const expected = c.dt ? Math.floor((b - a) / c.dt) + 1 : null;
      const av = st && expected ? Math.min(100, st.n / expected * 100) : null;
      const hr = eventsOf(c), evs = hr ? hr.events.filter((e) => e.t1 >= a && e.t0 <= b) : null;
      if (!st) return T('report.keineWerteImZeitraum', { color: c.color, p1: esc(c.name), p2: esc(c.unit || ''), p3: land ? 8 : 7 });
      return `<tr><td class="l"><i class="sw" style="background:${c.color}"></i>${esc(c.name)}</td><td>${esc(c.unit || '')}</td>
        <td>${fmtNum(st.mn)}</td><td>${fmtNum(st.mx)}</td><td>${fmtCalc(st.mean)}</td>${land ? `<td>${fmtCalc(st.median)}</td>` : ''}<td>${fmtCalc(st.std)}</td>
        <td>${av == null ? '–' : fmtNum(av) + ' %'}</td><td>${evs ? `${evs.length}` : '–'}</td></tr>`;
    }).join('');
    parts.push(T('report.kennzahlenKurveEinheitMinimum', { p0: land ? T('report.median') : '', rows }));
  }

  // events
  if (cfg.events) {
    const blocks = [];
    for (const c of vis) {
      const hr = eventsOf(c);
      if (!hr) continue;
      const evs = hr.events.filter((e) => e.t1 >= a && e.t0 <= b);
      const tot = evs.reduce((s2, e) => s2 + e.dur, 0);
      const u = c.unit ? ' ' + esc(c.unit) : '';
      blocks.push(T('report.ereignisSeGesamtDes', { color: c.color, p1: esc(c.name), p2: esc(hlRuleText(c)), p3: evs.length, p4: fmtDur(tot), p5: fmtNum(tot / (b - a) * 100) })
        + (evs.length ? T('report.beginnEndeDauerExtremwert')
          + evs.slice(0, 100).map((e, i) => `<tr><td>${i + 1}</td><td class="l">${fmtDT(e.t0)}</td><td class="l">${fmtDT(e.t1)}</td><td>${fmtDur(e.dur)}</td><td>${fmtNum(e.ext)}${u}</td></tr>`).join('')
          + `</tbody></table>${evs.length > 100 ? T('report.nurDieErsten100') : ''}` : ''));
    }
    if (blocks.length) parts.push(T('report.ereignisse', { p0: blocks.join('') }));
  }

  // interval table
  if (cfg.table) {
    const ex = S.settings.export || {};
    const per = land ? 7 : 4;
    const ivLabel = INTERVALS.find((x) => x.id === cfg.tableIv).label;
    for (let g = 0; g < vis.length; g += per) {
      const group = vis.slice(g, g + per);
      const tbl = RP_TABLES.get(g) || computeTable(reportTableCfg(cfg, group, a, b));
      if (!tbl.ok) continue;
      const head = tbl.header.slice(2).filter((h) => h.text !== T('export.datenqualitaet')).map((h) => `<th>${esc(h.text).replace(/ – /, '<br>')}${h.unit ? `<br><span class="muted">[${esc(h.unit)}]</span>` : ''}</th>`).join('');
      const body = tbl.rows.slice(0, 400).map((r) => `<tr><td class="l nw">${fmtDT(r.s, false)}</td><td class="l nw">${fmtDT(r.e - 1000, false)}</td>${r.cells.map((v) => `<td>${fmtCalc(v)}</td>`).join('')}<td class="l small">${r.hint === 'OK' ? '' : esc(r.hint)}</td></tr>`).join('');
      parts.push(T('report.beginnEndeHinweis', { p0: g ? '' : 'newpage', p1: g ? '' : T('report.intervallwerte'), p2: esc(ivLabel), p3: g ? T('report.fortsetzung') : '', head, body, p6: tbl.rows.length > 400 ? T('report.gekuerztAuf400Zeilen') : '', p7: g ? '' : T('report.kennzahlJeKurveWie', { p0: ex.dayStart && ex.dayStart !== '00:00:00' ? T('report.tagesbeginn', { p0: esc(ex.dayStart) }) : '' }) }));
    }
  }

  // analysis per curve: each tab of the analysis can be chosen on its own
  const anaKinds = ['hist', 'dur', 'day', 'fft', 'xy'].filter((k) => cfg[k]);
  if (anaKinds.length) {
    const blocks = [];
    const gw = Math.floor((contentW - 20) / 2), gh = 200;
    const fig = (cv, caption) => `<figure><img src="${cv.toDataURL('image/png')}"><figcaption>${esc(caption)}</figcaption></figure>`;
    const note = (text) => `<figure><div class="rp-note">${esc(text)}</div></figure>`;
    for (const c0 of vis.slice(0, 12)) {
      const c = Lazy.pick(c0), big = Lazy.isBig(c0);   // work file: original values of the range (or block-wise)
      const st = calcStats(c0, a, b);
      if (!st) continue;
      const figs = [];
      const cv = () => document.createElement('canvas');
      if (cfg.hist || cfg.dur) {
        let sorted = null;
        if (!st.big) { const v = dv(c), lo = lb(c.t, a), hi = ub(c.t, b); sorted = v.slice(lo, hi).sort(); }
        if (cfg.hist) { const x = cv(); renderHist(st.big ? c0 : c, st, sorted, x, gw, gh, true); figs.push(fig(x, T('report.cap.hist'))); }
        if (cfg.dur) { const x = cv(); if (st.big) renderDuration(c0, a, b, x, gw, gh, st.dur); else renderDuration(c, a, b, x, gw, gh); figs.push(fig(x, T('report.cap.dur'))); }
      }
      const pre = RP_ANA.get(c0.id) || {};
      if (cfg.day) {
        const x = cv();
        if (big) renderDayProfile(c0, a, b, { cv: x, w: gw, h: gh, silent: true, pre: pre.day || { sum: [], cnt: [], mn: [], mx: [] } });
        else renderDayProfile(c, a, b, { cv: x, w: gw, h: gh, silent: true });
        figs.push(fig(x, T('report.cap.day')));
      }
      if (cfg.fft) {
        const x = cv();
        renderSpectrum(big ? c0 : c, a, b, { cv: x, w: gw, h: gh, silent: true, sp: pre.fft || null });   // synchronous with sp
        figs.push(fig(x, big ? T('report.cap.fftBig') : T('report.cap.fft')));
      }
      if (cfg.xy) {
        const other = xyPartner(c0, vis);
        if (!other) figs.push(note(T('report.xyNoPartner')));
        else if (big || Lazy.isBig(other)) figs.push(note(T('report.xyTooLarge')));
        else {
          const x = cv();
          renderXY(c, a, b, Lazy.pick(other), { cv: x, w: gw, h: gh, silent: true });
          figs.push(fig(x, T('report.cap.xy', { other: other.name })));
        }
      }
      if (figs.length) blocks.push(`<div class="gpair avoid"><h3><i class="sw" style="background:${c0.color}"></i>${esc(c0.name)}${c0.unit ? ` [${esc(c0.unit)}]` : ''}</h3><div class="g2">${figs.join('')}</div></div>`);
    }
    if (blocks.length) parts.push(`<section class="newpage"><h2>${esc(T('report.analysisTitle'))}</h2>${blocks.join('')}</section>`);
  }

  if (cfg.note.trim()) parts.push(T('report.bemerkungen', { p0: esc(cfg.note).replace(/\n/g, '<br>') }));

  const css = `
  @page { size: A4 ${land ? 'landscape' : 'portrait'}; margin: 15mm 14mm 17mm;
    @bottom-left { content: "${esc(cfg.title).replace(/"/g, '\\"')} · ${T('report.madeWith')}"; font: 8pt 'Segoe UI', Arial, sans-serif; color: #888; }
    @bottom-right { content: "${T('report.pageWord')} " counter(page) " / " counter(pages); font: 8pt 'Segoe UI', Arial, sans-serif; color: #888; } }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font: 9.5pt/1.4 'Segoe UI', Arial, sans-serif; color: #111; margin: 0; }
  @media screen { body { max-width: ${contentW + 60}px; margin: 20px auto; padding: 30px; background: #fff; box-shadow: 0 2px 16px rgba(0,0,0,.12); } html { background: #eee; } }
  header { border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 14px; }
  .brand { font-size: 8pt; letter-spacing: .08em; text-transform: uppercase; color: #666; }
  h1 { font-size: 19pt; margin: 2px 0 2px; } .sub { font-size: 11pt; color: #444; margin-bottom: 6px; }
  h2 { font-size: 11.5pt; margin: 18px 0 6px; padding-top: 6px; border-top: 1px solid #ddd; }
  h3 { font-size: 10pt; margin: 12px 0 4px; display: flex; align-items: center; gap: 6px; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  table.meta th { text-align: left; color: #666; font-weight: 500; width: 110px; padding: 1px 0; vertical-align: top; }
  table.meta td { padding: 1px 0; }
  table.grid th, table.grid td { border-bottom: 1px solid #e3e3e3; padding: 3px 6px; text-align: right; }
  table.grid th { font-weight: 600; color: #555; border-bottom: 1.5px solid #999; font-size: 8.5pt; vertical-align: bottom; }
  table.grid .l { text-align: left; } table.small { font-size: 8pt; } td.small { font-size: 7.5pt; color: #8a4b00; }
  thead { display: table-header-group; } tr { break-inside: avoid; }
  .muted { color: #777; } .foot { color: #777; font-size: 8pt; margin: 4px 0 0; }
  i.sw { display: inline-block; width: 10px; height: 3px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
  img.chart { width: 100%; display: block; border: 1px solid #e3e3e3; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 6px; font-size: 8.5pt; }
  .legend i { display: inline-block; width: 14px; height: 3px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
  .avoid { break-inside: avoid; } .newpage { break-before: page; } h2, h3 { break-after: avoid; }
  td.nw { white-space: nowrap; font-size: 7.5pt; }
  .g2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .rp-note { border: 1px solid #ddd; border-radius: 4px; padding: 10px; color: #666; font-size: 8.5pt; min-height: 60px; }
  figure { margin: 0; } figure img { width: 100%; border: 1px solid #eee; } figcaption { font-size: 7.5pt; color: #777; }
  .note { border: 1px solid #ddd; border-radius: 4px; padding: 8px 10px; min-height: 40px; }`;
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${esc(cfg.title)}</title><style>${css}</style></head><body>${parts.join('\n')}</body></html>`;
}

function hlRuleText(c) {
  const h = c.cfg.hl, u = c.unit ? ' ' + c.unit : '';
  if (h.type === 'limits') return [h.hi != null ? `> ${fmtNum(h.hi)}${u}` : '', h.lo != null ? `< ${fmtNum(h.lo)}${u}` : ''].filter(Boolean).join(T('report.or'));
  if (h.type === 'dev') {
    const ref = h.ref === 'value' ? T('report.sollwert', { p0: fmtNum(h.refValue), u }) : h.ref === 'mavg' ? T('report.gleitendemMittelwert', { p0: fmtDur(h.refWin) }) : T('report.kurve', { p0: h.refCurveName || '' });
    return T('report.abweichungVon', { p0: fmtNum(h.tol), p1: h.mode === 'pct' ? ' %' : u, ref });
  }
  if (h.type === 'grad') return T('report.aenderungPro', { p0: fmtNum(h.rate), u, p2: { 1000: 's', 60000: 'min', 3600000: 'h' }[h.per] || 'min' });
  return '';
}

async function saveReportPdf() {
  const cfg = reportCfg();
  S.settings.report = cfg; saveSettings();
  $('rpPdf').disabled = true;
  setStatus(T('report.erzeugePdf'));
  try {
    Busy.show(T('report.berichtWirdVorbereitet'), T('report.grafikenWerdenErzeugt'), false, 100);
    await new Promise((r) => setTimeout(r, 30));
    const html = await Lazy.exclusive(async () => { await prepareReportData(cfg); return buildReportHTML(cfg); });
    Busy.hide();
    const stamp = toInput(Date.now() - new Date().getTimezoneOffset() * 6e4).replace(/[-:]/g, '').replace('T', '_').slice(0, 13);
    const fname = `${cfg.title.replace(/[^\wäöüÄÖÜß -]+/g, '').trim().replace(/\s+/g, '_') || T('report.bericht')}_${stamp}.pdf`;
    try {
      Busy.show(T('report.pdfWirdErzeugt'), T('report.einenMomentBitte', { p0: cfg.orient === 'landscape' ? T('report.a4Quer') : T('report.a4Hoch') }), false, 0);
      const rr = await api('/api/pdf_render', { html }).finally(() => Busy.hide());
      const r = await api('/api/pdf_save', { token: rr.token, filename: fname, initialDir: S.settings.exportDir || null });
      if (!r.path) { setStatus(T('report.pdfAbgebrochen')); return; }
      S.settings.exportDir = r.path.replace(/[\\/][^\\/]*$/, ''); saveSettings();
      toast(T('report.pdfBerichtGespeichert'), r.path);
      $('reportDlg').close();
    } catch (e) {
      setStatus(T('report.direktePdfErzeugungNicht'));
      printReport();
    }
  } finally { Busy.hide(); $('rpPdf').disabled = false; }
}
function printReport() {
  const f = $('rpFrame');
  if (f.contentWindow) f.contentWindow.print();
}

$('reportDlg').addEventListener('input', updateReportPreviewSoon);
$('reportDlg').addEventListener('change', updateReportPreviewSoon);
$('rpPdf').onclick = saveReportPdf;
$('rpPrint').onclick = () => { S.settings.report = reportCfg(); saveSettings(); printReport(); };
