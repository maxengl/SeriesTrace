// SPDX-License-Identifier: MIT
/* SeriesTrace – PDF-Bericht (HTML-Seite, die Edge/Chrome im Hintergrund als PDF druckt) */
'use strict';

const REPORT_DEFAULTS = {
  title: 'Auswertung', subtitle: '', author: '', range: 'view', orient: 'portrait',
  chart: true, kpi: true, events: true, table: false, tableIv: '1d', graphs: false, note: '',
};

function reportCfg() {
  return {
    title: $('rpTitle').value.trim() || 'Auswertung', subtitle: $('rpSub').value.trim(), author: $('rpAuthor').value.trim(),
    range: $('rpRange').value, orient: $('rpOrient').value,
    chart: $('rpChart').checked, kpi: $('rpKpi').checked, events: $('rpEvents').checked,
    table: $('rpTable').checked, tableIv: $('rpTableIv').value, graphs: $('rpGraphs').checked,
    note: $('rpNote').value,
  };
}

function openReport() {
  if (!S.curves.length || !S.view) { setStatus('Bitte zuerst Daten laden.'); return; }
  const p = { ...REPORT_DEFAULTS, ...(S.settings.report || {}) };
  $('rpTitle').value = p.title; $('rpSub').value = p.subtitle; $('rpAuthor').value = p.author;
  $('rpRange').value = S.ana.on ? 'ana' : 'view';
  $('rpRange').querySelector('[value=ana]').disabled = !S.ana.on;
  $('rpOrient').value = p.orient;
  $('rpChart').checked = p.chart; $('rpKpi').checked = p.kpi; $('rpEvents').checked = p.events;
  $('rpTable').checked = p.table; $('rpTableIv').value = p.tableIv; $('rpGraphs').checked = p.graphs;
  $('rpNote').value = p.note;
  $('rpEventsRow').classList.toggle('dis', !S.curves.some((c) => c.hlRes && c.visible));
  $('reportDlg').showModal();
  updateReportPreview();
}

let rpTimer = 0;
function updateReportPreviewSoon() { clearTimeout(rpTimer); rpTimer = setTimeout(updateReportPreview, 350); }
function updateReportPreview() {
  const cfg = reportCfg();
  $('rpTableIvRow').hidden = !cfg.table;
  try {
    const html = buildReportHTML(cfg);
    $('rpFrame').srcdoc = html;
    $('rpMsg').textContent = '';
  } catch (e) { $('rpMsg').textContent = e.message; }
}

/** Diagramm in fester Größe zeichnen und als Bild zurückgeben */
function renderChartImage(view, w, h, scale) {
  const keep = { size: S.size, plot: S.plot, view: S.view, ana: S.ana.on, hoverX: S.hoverX, pinT: S.pinT };
  S.size = { w, h, dpr: scale };
  S.plot = { x: 72, y: 26, w: w - 72 - 18, h: h - 26 - 40 };
  S.view = { ...view }; S.ana.on = false; S.hoverX = null; S.pinT = null;
  for (const c of [cBase, cOver]) { c.width = Math.round(w * scale); c.height = Math.round(h * scale); }
  drawBase();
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
  if (cfg.range === 'ana' && S.ana.on) return { a: Math.min(S.ana.a, S.ana.b), b: Math.max(S.ana.a, S.ana.b), label: 'Analysebereich' };
  return { a: S.view.t0, b: S.view.t1, label: 'Ansicht' };
}

function buildReportHTML(cfg) {
  const vis = visCurves();
  if (!vis.length) throw new Error('Keine sichtbare Kurve – bitte mindestens eine Kurve einblenden.');
  const { a, b, label } = rangeOf(cfg);
  const land = cfg.orient === 'landscape';
  const contentW = land ? 1000 : 700;                          // CSS-Pixel bei A4
  const parts = [];
  const filtered = vis.filter((c) => c.vf);
  const now = Date.now() - new Date().getTimezoneOffset() * 6e4;   // lokale Zeit als "naive" Zeit

  // Kopf
  parts.push(`<header>
    <div class="brand">SeriesTrace · Bericht</div>
    <h1>${esc(cfg.title)}</h1>${cfg.subtitle ? `<div class="sub">${esc(cfg.subtitle)}</div>` : ''}
    <table class="meta">
      <tr><th>Zeitraum</th><td>${fmtDT(a)} – ${fmtDT(b)} <span class="muted">(${fmtDur(b - a)}, ${label})</span></td></tr>
      <tr><th>Datenquelle</th><td>${esc(S.settings.lastFolder || '')} <span class="muted">· ${S.files.filter((f) => !f.excluded).length} Datei(en), ${vis.length} von ${S.curves.length} Kurven</span></td></tr>
      <tr><th>Erstellt</th><td>${fmtDT(now, false).slice(0, 16)}${cfg.author ? ' · ' + esc(cfg.author) : ''}</td></tr>
      ${filtered.length ? `<tr><th>Hinweis</th><td>Gefiltert dargestellt: ${filtered.map((c) => esc(c.name)).join(', ')}</td></tr>` : ''}
    </table>
  </header>`);

  // Diagramm + Legende
  if (cfg.chart) {
    const h = land ? 340 : 400;
    const img = renderChartImage({ t0: a, t1: b }, contentW, h, 2.2);
    parts.push(`<section class="avoid"><h2>Verlauf</h2><img class="chart" src="${img}">
      <div class="legend">${vis.map((c) => `<span><i style="background:${c.color}"></i>${esc(c.name)}${c.unit ? ` [${esc(c.unit)}]` : ''}${c.vf ? ' (gefiltert)' : ''}</span>`).join('')}</div></section>`);
  }

  // Kennzahlen
  if (cfg.kpi) {
    const rows = vis.map((c) => {
      const st = calcStats(c, a, b);
      const expected = c.dt ? Math.floor((b - a) / c.dt) + 1 : null;
      const av = st && expected ? Math.min(100, st.n / expected * 100) : null;
      const evs = c.hlRes ? c.hlRes.events.filter((e) => e.t1 >= a && e.t0 <= b) : null;
      if (!st) return `<tr><td class="l"><i class="sw" style="background:${c.color}"></i>${esc(c.name)}</td><td>${esc(c.unit || '')}</td><td colspan="${land ? 8 : 7}" class="muted l">keine Werte im Zeitraum</td></tr>`;
      return `<tr><td class="l"><i class="sw" style="background:${c.color}"></i>${esc(c.name)}</td><td>${esc(c.unit || '')}</td>
        <td>${fmtNum(st.mn)}</td><td>${fmtNum(st.mx)}</td><td>${fmtCalc(st.mean)}</td>${land ? `<td>${fmtCalc(st.median)}</td>` : ''}<td>${fmtCalc(st.std)}</td>
        <td>${av == null ? '–' : fmtNum(av) + ' %'}</td><td>${evs ? `${evs.length}` : '–'}</td></tr>`;
    }).join('');
    parts.push(`<section class="avoid"><h2>Kennzahlen</h2><table class="grid">
      <thead><tr><th class="l">Kurve</th><th>Einheit</th><th>Minimum</th><th>Maximum</th><th>Mittelwert</th>${land ? '<th>Median</th>' : ''}<th>Std.-Abw.</th><th>Verfügbarkeit</th><th>Ereignisse</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <p class="foot">Verfügbarkeit = vorhandene ÷ erwartete Messwerte (typisches Messintervall). Ereignisse = erkannte Ereignisse im Zeitraum.</p></section>`);
  }

  // Ereignisse
  if (cfg.events) {
    const blocks = [];
    for (const c of vis) {
      if (!c.hlRes) continue;
      const evs = c.hlRes.events.filter((e) => e.t1 >= a && e.t0 <= b);
      const tot = evs.reduce((s2, e) => s2 + e.dur, 0);
      const u = c.unit ? ' ' + esc(c.unit) : '';
      blocks.push(`<h3><i class="sw" style="background:${c.color}"></i>${esc(c.name)} – ${esc(hlRuleText(c))}</h3>
        <p class="foot">${evs.length} Ereignis(se), gesamt ${fmtDur(tot)} (${fmtNum(tot / (b - a) * 100)} % des Zeitraums)</p>`
        + (evs.length ? `<table class="grid"><thead><tr><th>#</th><th class="l">Beginn</th><th class="l">Ende</th><th>Dauer</th><th>Extremwert</th></tr></thead><tbody>`
          + evs.slice(0, 100).map((e, i) => `<tr><td>${i + 1}</td><td class="l">${fmtDT(e.t0)}</td><td class="l">${fmtDT(e.t1)}</td><td>${fmtDur(e.dur)}</td><td>${fmtNum(e.ext)}${u}</td></tr>`).join('')
          + `</tbody></table>${evs.length > 100 ? '<p class="foot">… nur die ersten 100 Ereignisse aufgeführt.</p>' : ''}` : ''));
    }
    if (blocks.length) parts.push(`<section><h2>Ereignisse</h2>${blocks.join('')}</section>`);
  }

  // Intervalltabelle
  if (cfg.table) {
    const ex = S.settings.export || {};
    const per = land ? 7 : 4;
    const ivLabel = INTERVALS.find((x) => x.id === cfg.tableIv).label;
    for (let g = 0; g < vis.length; g += per) {
      const group = vis.slice(g, g + per);
      const T = computeTable({
        from: a, to: b - 1000, iv: cfg.tableIv, curves: group.map((c) => ({ id: c.id, fn: aggOf(c) })),
        dayOff: parseClock(ex.dayStart || '00:00:00'), weekStart: ex.weekStart ?? 1, yearStart: ex.yearStart ?? 0,
        xMin: false, xMax: false, xCount: false, xAvail: false, hint: true, minAvail: ex.minAvail ?? 80, blankLow: false,
        frozen: (ex.frozen ?? 60) * 6e4, thr: ex.thr ?? 0.5, complete: false, empty: true, filtered: true,
      });
      if (!T.ok) continue;
      const head = T.header.slice(2).filter((h) => h.text !== 'Datenqualität').map((h) => `<th>${esc(h.text).replace(/ – /, '<br>')}${h.unit ? `<br><span class="muted">[${esc(h.unit)}]</span>` : ''}</th>`).join('');
      const body = T.rows.slice(0, 400).map((r) => `<tr><td class="l nw">${fmtDT(r.s, false)}</td><td class="l nw">${fmtDT(r.e - 1000, false)}</td>${r.cells.map((v) => `<td>${fmtCalc(v)}</td>`).join('')}<td class="l small">${r.hint === 'OK' ? '' : esc(r.hint)}</td></tr>`).join('');
      parts.push(`<section class="${g ? '' : 'newpage'}"><h2>${g ? '' : 'Intervallwerte – '}${esc(ivLabel)}${g ? ' (Fortsetzung)' : ''}</h2>
        <table class="grid small"><thead><tr><th class="l">Beginn</th><th class="l">Ende</th>${head}<th class="l">Hinweis</th></tr></thead><tbody>${body}</tbody></table>
        ${T.rows.length > 400 ? '<p class="foot">… gekürzt auf 400 Zeilen – vollständige Daten über den CSV-Export.</p>' : ''}
        ${g ? '' : `<p class="foot">Kennzahl je Kurve wie im Exportdialog eingestellt${ex.dayStart && ex.dayStart !== '00:00:00' ? `; Tagesbeginn ${esc(ex.dayStart)}` : ''}.</p>`}</section>`);
    }
  }

  // Detailgrafiken
  if (cfg.graphs) {
    const cells = [];
    const gw = Math.floor((contentW - 20) / 2);
    for (const c of vis.slice(0, 12)) {
      const st = calcStats(c, a, b);
      if (!st) continue;
      const v = dv(c), lo = lb(c.t, a), hi = ub(c.t, b);
      const sorted = v.slice(lo, hi).sort();
      const cv1 = document.createElement('canvas'), cv2 = document.createElement('canvas');
      renderHist(c, st, sorted, cv1, gw, 200, true);
      renderDuration(c, a, b, cv2, gw, 200);
      cells.push(`<div class="gpair avoid"><h3><i class="sw" style="background:${c.color}"></i>${esc(c.name)}${c.unit ? ` [${esc(c.unit)}]` : ''}</h3>
        <div class="g2"><figure><img src="${cv1.toDataURL('image/png')}"><figcaption>Verteilung (Mittelwert durchgezogen, Median gestrichelt)</figcaption></figure>
        <figure><img src="${cv2.toDataURL('image/png')}"><figcaption>Dauerlinie (Anteil der Zeit ≥ Wert)</figcaption></figure></div></div>`);
    }
    if (cells.length) parts.push(`<section class="newpage"><h2>Verteilung und Dauerlinie</h2>${cells.join('')}</section>`);
  }

  if (cfg.note.trim()) parts.push(`<section class="avoid"><h2>Bemerkungen</h2><div class="note">${esc(cfg.note).replace(/\n/g, '<br>')}</div></section>`);

  const css = `
  @page { size: A4 ${land ? 'landscape' : 'portrait'}; margin: 15mm 14mm 17mm;
    @bottom-left { content: "${esc(cfg.title).replace(/"/g, '\\"')} · erstellt mit SeriesTrace"; font: 8pt 'Segoe UI', Arial, sans-serif; color: #888; }
    @bottom-right { content: "Seite " counter(page) " / " counter(pages); font: 8pt 'Segoe UI', Arial, sans-serif; color: #888; } }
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
  figure { margin: 0; } figure img { width: 100%; border: 1px solid #eee; } figcaption { font-size: 7.5pt; color: #777; }
  .note { border: 1px solid #ddd; border-radius: 4px; padding: 8px 10px; min-height: 40px; }`;
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${esc(cfg.title)}</title><style>${css}</style></head><body>${parts.join('\n')}</body></html>`;
}

function hlRuleText(c) {
  const h = c.cfg.hl, u = c.unit ? ' ' + c.unit : '';
  if (h.type === 'limits') return [h.hi != null ? `> ${fmtNum(h.hi)}${u}` : '', h.lo != null ? `< ${fmtNum(h.lo)}${u}` : ''].filter(Boolean).join(' oder ');
  if (h.type === 'dev') {
    const ref = h.ref === 'value' ? `Sollwert ${fmtNum(h.refValue)}${u}` : h.ref === 'mavg' ? `gleitendem Mittelwert (${fmtDur(h.refWin)})` : `Kurve „${h.refCurveName || ''}“`;
    return `Abweichung > ${fmtNum(h.tol)}${h.mode === 'pct' ? ' %' : u} von ${ref}`;
  }
  if (h.type === 'grad') return `Änderung > ${fmtNum(h.rate)}${u} pro ${{ 1000: 's', 60000: 'min', 3600000: 'h' }[h.per] || 'min'}`;
  return '';
}

async function saveReportPdf() {
  const cfg = reportCfg();
  S.settings.report = cfg; saveSettings();
  $('rpPdf').disabled = true;
  setStatus('Erzeuge PDF …');
  try {
    Busy.show('Bericht wird vorbereitet', 'Grafiken werden erzeugt …', false, 100);
    await new Promise((r) => setTimeout(r, 30));
    const html = buildReportHTML(cfg);
    Busy.hide();
    const stamp = toInput(Date.now() - new Date().getTimezoneOffset() * 6e4).replace(/[-:]/g, '').replace('T', '_').slice(0, 13);
    const fname = `${cfg.title.replace(/[^\wäöüÄÖÜß -]+/g, '').trim().replace(/\s+/g, '_') || 'Bericht'}_${stamp}.pdf`;
    try {
      Busy.show('PDF wird erzeugt', `${cfg.orient === 'landscape' ? 'A4 quer' : 'A4 hoch'} · einen Moment bitte …`, false, 0);
      const rr = await api('/api/pdf_render', { html }).finally(() => Busy.hide());
      const r = await api('/api/pdf_save', { token: rr.token, filename: fname, initialDir: S.settings.exportDir || null });
      if (!r.path) { setStatus('PDF abgebrochen.'); return; }
      S.settings.exportDir = r.path.replace(/[\\/][^\\/]*$/, ''); saveSettings();
      toast('PDF-Bericht gespeichert', r.path);
      $('reportDlg').close();
    } catch (e) {
      setStatus('Direkte PDF-Erzeugung nicht möglich – bitte im Druckdialog „Als PDF speichern“ wählen.');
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
