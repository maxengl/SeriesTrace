// SPDX-License-Identifier: MIT
/* SeriesTrace – Laden, Legende, Bereichsanalyse, Werkzeugleiste, Start */
'use strict';

let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api('/api/settings', S.settings).catch(() => {}), 400);
}

/* ------------------------------------------------------------------ Laden */
async function chooseFolder() {
  try {
    const r = await api('/api/choose_folder', { initial: $('folderPath').value || S.settings.lastFolder || S.settings.prevFolder || null });
    if (r.path) { $('folderPath').value = r.path; await openFolder(r.path); }
  } catch (e) { setStatus(e.message + ' – Pfad bitte oben eintragen und Enter drücken.'); }
}

async function openFolder(folder) {
  folder = (folder || '').trim();
  if (!folder) return;
  const recursive = $('chkRecursive').checked;
  setStatus('Lese CSV-Dateien …');
  let cancelled = false;
  Busy.show('Daten werden geladen', 'Ordner wird durchsucht …', true, 120, () => {
    cancelled = true;
    api('/api/cancel', {}).catch(() => {});
  });
  let polling = true;
  const poll = async () => {
    while (polling) {
      try {
        const p = await api('/api/progress');
        if (polling && p.active) {
          Busy.progress(p.pct * 0.82, p.phase === 'merge' ? 'Kurven werden zusammengeführt …'
            : p.count ? `Datei ${p.index} von ${p.count}: ${p.file}` : 'Ordner wird durchsucht …');
        }
      } catch (e) { /* ignorieren */ }
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  poll();
  try {
    const fc = folderCfg(folder);
    const res = await api('/api/open', { folder, recursive, options: fc.options, exclude: fc.exclude, pattern: fc.pattern, perf: S.settings.perf || null })
      .finally(() => { polling = false; });
    if (res.cancelled || cancelled) { onLoadCancelled(); return; }

    // neue Kurven erst vorbereiten; S.curves wird erst ersetzt, wenn alles übertragen ist (Abbrechen möglich)
    const hidden = new Set(S.settings.hidden || []);
    const used = new Set();
    const curves = res.curves.map((m) => {
      let color = S.settings.colors[m.name];
      if (!color) {
        color = PALETTE.find((p) => !used.has(p) && !Object.values(S.settings.colors).includes(p))
             || PALETTE.find((p) => !used.has(p)) || PALETTE[used.size % PALETTE.length];
        S.settings.colors[m.name] = color;
      }
      used.add(color);
      return { ...m, color, visible: !hidden.has(m.name), t: null, v: null, vf: null, hlRes: null,
        cfg: mergeCfg(S.settings.curveCfg[m.name]) };
    });

    // Übertragung: Kurven mit gemeinsamer Zeitachse (gleicher tkey) holen die Zeitwerte nur einmal
    let done = 0, doneVals = 0;
    const totalVals = curves.reduce((s, c) => s + c.n, 0) || 1;
    Busy.progress(82, 'Kurven werden übertragen …');
    const getPart = async (id, part) => {
      const buf = await (await fetch(`/api/series?id=${id}&part=${part}`)).arrayBuffer();
      return new Float64Array(buf, 8, new DataView(buf).getUint32(0, true));
    };
    const timeAxes = new Map();
    const axisOf = (c) => {
      if (!timeAxes.has(c.tkey)) timeAxes.set(c.tkey, getPart(c.id, 't'));
      return timeAxes.get(c.tkey);
    };
    const queue = [...curves];
    const worker = async () => {
      while (queue.length && !cancelled) {
        const c = queue.shift();
        [c.t, c.v] = await Promise.all([axisOf(c), getPart(c.id, 'v')]);
        done++; doneVals += c.n;
        Busy.progress(82 + 14 * doneVals / totalVals, `Kurve ${done} von ${curves.length}: ${c.name}`);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (cancelled) { onLoadCancelled(); return; }
    S.curves = curves;
    S.files = res.files;
    S.settings.lastFolder = S.settings.prevFolder = res.folder;
    S.settings.recursive = recursive;
    $('folderPath').value = res.folder;
    Busy.progress(96, 'Filter und Berechnungen …');
    await new Promise((r) => setTimeout(r, 0));
    for (const c of S.curves) recomputeCurve(c);
    applyCalcCurves();
    recomputeHighlights();

    const withData = S.curves.filter((c) => c.n > 0);
    if (withData.length) {
      const t0 = Math.min(...withData.map((c) => c.tmin)), t1 = Math.max(...withData.map((c) => c.tmax));
      const keep = S.view && S.full && S.view.t1 > t0 && S.view.t0 < t1;
      S.full = { t0, t1: t1 > t0 ? t1 : t0 + 1000 };
      if (!keep) { S.view = { ...S.full }; S.yFix = null; S.hist = []; }
    } else { S.full = null; S.view = null; }
    if (!S.curves.find((c) => c.id === S.activeId && c.visible)) S.activeId = null;
    S.pinT = null;
    if (S.ana.on && S.full) clampAna();
    for (const f of S.listeners) f();            // Zeitanzeige, Übersicht usw. aktualisieren

    const total = S.curves.reduce((s, c) => s + (c.calc ? 0 : c.n), 0);
    const usedFiles = S.files.filter((f) => !f.excluded);
    const errs = usedFiles.filter((f) => f.error).length, conf = S.curves.filter((c) => c.conflicts).length;
    setStatus(`${usedFiles.length} Datei(en) · ${S.curves.length} Kurve(n) · ${total.toLocaleString('de-DE')} Werte · ${String(res.seconds).replace('.', ',')} s`
      + (errs ? ` · ${errs} Datei(en) nicht lesbar – siehe „Dateien“` : '') + (conf ? ` · ${conf} Kurve(n) mit widersprüchlichen Werten – siehe „Dateien“` : '')
      + (S.files.length === 0 ? ' · keine CSV-Dateien im Ordner' : ''));
    $('empty').hidden = S.curves.length > 0;
    document.body.classList.toggle('no-data', !S.curves.length);
    if (!S.curves.length) {
      $('empty').querySelector('.empty-title').textContent = S.files.length ? 'Keine Kurven erkannt' : 'Keine CSV-Dateien gefunden';
      $('empty').querySelector('.muted').textContent = S.files.length
        ? 'Über „Dateien“ lassen sich Trennzeichen, Zeitformat usw. manuell festlegen.' : 'Bitte einen anderen Ordner wählen oder „Unterordner“ aktivieren.';
    }
    saveSettings();
    renderLegend();
    updateRangeUI();
    scheduleBase();
    scheduleStats();
    if (DT.open) { fillDetailSelect(); updateDetailSpin(); }
  } catch (e) {
    setStatus('Fehler: ' + e.message);
    toast('Ordner konnte nicht geladen werden', e.message);
  } finally {
    polling = false;
    Busy.hide();
  }
}

function onLoadCancelled() {
  $('folderPath').value = S.settings.lastFolder || '';
  setStatus(S.curves.length ? 'Laden abgebrochen – der bisherige Stand wird weiter angezeigt.' : 'Laden abgebrochen.');
  toast('Laden abgebrochen', S.curves.length ? 'Der bisherige Stand bleibt erhalten.' : '');
}

/* ------------------------------------------------------------------ Einstellungen (Leistung) */
let SYS = { cores: 1, memAvailable: null };
const effectiveCores = (req) => {
  const lim = Math.max(1, SYS.cores - 1);
  const n = parseInt(req, 10) > 0 ? parseInt(req, 10) : Math.max(1, Math.floor(SYS.cores / 2));
  return Math.max(1, Math.min(n, lim));
};
function updateSetInfo() {
  const on = $('setPar').checked, req = $('setCores').value.trim();
  $('setCores').disabled = !on;
  $('setCores').max = SYS.cores;
  const mem = SYS.memAvailable ? ` · freier Arbeitsspeicher <b>${(SYS.memAvailable / 2 ** 30).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB</b>` : '';
  let used;
  if (!on) used = 'Genutzt wird: <b>1 Kern</b> (mehrere Kerne aus)';
  else {
    const n = effectiveCores(req), capped = parseInt(req, 10) > n;
    used = `Genutzt werden: <b>${n} ${n === 1 ? 'Kern' : 'Kerne'}</b>`
      + (!req ? ' (automatisch: Hälfte)' : capped ? ` (begrenzt – mindestens ein Kern bleibt frei)` : '')
      + (n < 2 ? ' – bei nur einem nutzbaren Kern wird wie bisher gelesen' : '');
  }
  $('setInfo').innerHTML = `Dieser Rechner: <b>${SYS.cores} ${SYS.cores === 1 ? 'Kern' : 'Kerne'}</b>${mem}<br>${used}`;
}
function updateDecInfo() {
  const keep = DECIMALS;
  setDecimals($('setDec').value);
  $('setDecInfo').innerHTML = `Beispiel – Messwert: <b>${fmtNum(12.3456789)}</b> · ${fmtNum(1234.56789)} · ${fmtNum(0.0123456)}<br>`
    + `Berechnet (z. B. Mittelwert): <b>${fmtCalc(12.3456789)}</b> · ${fmtCalc(1234.56789)} · ${fmtCalc(0.0123456)}`;
  DECIMALS = keep;
}
async function openSettings() {
  try { SYS = (await api('/api/info')).system || SYS; } catch (e) { /* letzte bekannte Werte */ }
  const p = S.settings.perf || {};
  $('setPar').checked = !!p.parallel;
  $('setCores').value = p.cores || '';
  $('setDec').value = S.settings.decimals ?? '';
  updateSetInfo();
  updateDecInfo();
  $('setDlg').showModal();
}
$('btnSettings').onclick = openSettings;
$('setPar').onchange = updateSetInfo;
$('setCores').oninput = updateSetInfo;
$('setDec').onchange = updateDecInfo;
$('setDlg').addEventListener('close', () => {
  if ($('setDlg').returnValue !== 'ok') return;
  const c = parseInt($('setCores').value, 10);
  S.settings.perf = { parallel: $('setPar').checked, cores: c > 0 ? c : null };
  S.settings.decimals = $('setDec').value === '' ? null : +$('setDec').value;
  setDecimals(S.settings.decimals);
  saveSettings();
  renderLegend(); updateStats(); updateDetailSoon(); scheduleOver();
  setStatus(S.settings.perf.parallel ? `Mehrere Kerne: ${effectiveCores(S.settings.perf.cores)} – gilt ab dem nächsten Laden.` : 'Einlesen auf einem Kern.');
});

/* ------------------------------------------------------------------ Bereichsanalyse */
function toggleAnalysis(on = !S.ana.on) {
  S.ana.on = on && !!S.view;
  $('tbAna').classList.toggle('on', S.ana.on);
  $('analysisBar').hidden = !S.ana.on;
  if (S.ana.on) {
    const span = S.view.t1 - S.view.t0;
    S.ana.a = snapT(S.view.t0 + span * 0.25);
    S.ana.b = snapT(S.view.t0 + span * 0.75);
    clampAna();
  }
  renderLegend();
  scheduleOver();
  scheduleStats();
  updateDetailSoon();
}
function clampAna() {
  if (S.ana.a > S.ana.b) [S.ana.a, S.ana.b] = [S.ana.b, S.ana.a];
  updateAnaUI();
}
function updateAnaUI() {
  const ae = document.activeElement;
  if (ae !== $('anaA')) $('anaA').value = toInput(S.ana.a);
  if (ae !== $('anaB')) $('anaB').value = toInput(S.ana.b);
  const a = Math.min(S.ana.a, S.ana.b), b = Math.max(S.ana.a, S.ana.b);
  $('anaDur').textContent = `${fmtDT(a)} – ${fmtDT(b)}  ·  Dauer ${fmtDur(b - a)}`;
}

function calcStats(c, a, b) {
  if (!c.t) return null;
  const t = c.t, v = dv(c), lo = lb(t, a), hi = ub(t, b), n = hi - lo;
  if (n <= 0) return null;
  let mn = Infinity, mx = -Infinity, mnT = 0, mxT = 0, mean = 0, M2 = 0;
  for (let i = lo; i < hi; i++) {
    const x = v[i];
    if (x < mn) { mn = x; mnT = t[i]; }
    if (x > mx) { mx = x; mxT = t[i]; }
    const d = x - mean; mean += d / (i - lo + 1); M2 += d * (x - mean);
  }
  const sorted = v.slice(lo, hi).sort();
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  let tw = mean;
  if (n > 1) {
    let area = 0;
    for (let i = lo + 1; i < hi; i++) area += (v[i] + v[i - 1]) / 2 * (t[i] - t[i - 1]);
    const span = t[hi - 1] - t[lo];
    if (span > 0) tw = area / span;
  }
  return { n, mn, mx, mnT, mxT, range: mx - mn, mean, median, std: n > 1 ? Math.sqrt(M2 / (n - 1)) : 0, tw,
    first: v[lo], last: v[hi - 1], delta: v[hi - 1] - v[lo] };
}

const STAT_COLS = [            // [Schlüssel, Spaltenname, Erklärung, berechnet (eine Nachkommastelle mehr)]
  ['n', 'Anzahl', 'Anzahl Messwerte zwischen den Linealen A und B'],
  ['mn', 'Minimum', 'Kleinster Wert im Bereich – Zeitpunkt im Tooltip der Zelle'],
  ['mx', 'Maximum', 'Größter Wert im Bereich – Zeitpunkt im Tooltip der Zelle'],
  ['range', 'Spannweite', 'Maximum − Minimum'],
  ['mean', 'Mittelwert', 'Arithmetischer Mittelwert: Summe der Werte geteilt durch ihre Anzahl', true],
  ['median', 'Median', 'Mittlerer Wert der sortierten Werte – unempfindlich gegen Ausreißer', true],
  ['std', 'Std.-Abw.', 'Empirische Standardabweichung (n−1): typische Abweichung vom Mittelwert', true],
  ['tw', 'Zeitgew. Mittel', 'Zeitgewichteter Mittelwert (Trapezregel) – sinnvoll bei unregelmäßigen Messintervallen', true],
  ['first', 'Startwert', 'Erster Wert im Bereich'], ['last', 'Endwert', 'Letzter Wert im Bereich'],
  ['delta', 'Δ Ende−Start', 'Endwert − Startwert, z. B. Zuwachs eines Zählers'],
];

let statsTimer = 0;
function scheduleStats() {
  if (!S.ana.on) return;
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => { updateStats(); updateDetailSoon(); }, 60);
}
function updateStats() {
  if (!S.ana.on) return;
  const a = Math.min(S.ana.a, S.ana.b), b = Math.max(S.ana.a, S.ana.b);
  S.stats.clear();
  for (const c of S.curves) {
    const ref = S.rowRefs.get(c.id);
    const st = c.visible ? calcStats(c, a, b) : null;
    S.stats.set(c.id, st);
    if (!ref || !ref.stats) continue;
    STAT_COLS.forEach(([k], i) => {
      const td = ref.stats[i];
      if (!st) { td.textContent = '–'; td.title = ''; return; }
      td.textContent = k === 'n' ? st.n.toLocaleString('de-DE') : STAT_COLS[i][3] ? fmtCalc(st[k]) : fmtNum(st[k]);
      td.title = k === 'mn' ? 'am ' + fmtDT(st.mnT) : k === 'mx' ? 'am ' + fmtDT(st.mxT) : '';
    });
  }
}

function copyStats() {
  const a = Math.min(S.ana.a, S.ana.b), b = Math.max(S.ana.a, S.ana.b);
  const num = (x) => (x == null || !isFinite(x) ? '' : String(+x.toPrecision(12)).replace('.', ','));
  const lines = [`Analysebereich\t${fmtDT(a)}\t${fmtDT(b)}\tDauer\t${fmtDur(b - a)}`, '',
    ['Kurve', 'Einheit', 'Filter', ...STAT_COLS.map((c) => c[1]), 'Zeitpunkt Minimum', 'Zeitpunkt Maximum'].join('\t')];
  for (const c of S.curves) {
    const st = S.stats.get(c.id);
    if (!st) continue;
    lines.push([c.name, c.unit || '', c.vf ? 'ja' : '', ...STAT_COLS.map(([k]) => num(st[k])), fmtDT(st.mnT), fmtDT(st.mxT)].join('\t'));
  }
  navigator.clipboard.writeText(lines.join('\r\n')).then(
    () => setStatus('Statistik in die Zwischenablage kopiert.'),
    () => setStatus('Kopieren nicht möglich.'));
}

/* ------------------------------------------------------------------ Legende */
function renderLegend() {
  const thead = $('legendTable').tHead, tbody = $('legendTable').tBodies[0];
  const extra = S.ana.on
    ? STAT_COLS.map(([, l, tip]) => `<th data-tip="${esc(l)}|${esc(tip)}">${l}</th>`).join('')
    : '<th data-tip="Werte|Anzahl Messwerte der Kurve (alle Dateien)">Werte</th><th data-tip="Intervall|Typisches Messintervall (Median der Zeitabstände)">Intervall</th><th class="l" data-tip="Erster Zeitstempel|Ältester Wert der Kurve">Erster Zeitstempel</th><th class="l" data-tip="Letzter Zeitstempel|Neuester Wert der Kurve">Letzter Zeitstempel</th><th data-tip="Dateien|Anzahl Dateien, in denen die Kurve vorkommt">Dateien</th>';
  thead.innerHTML = `<tr><th class="l" title="Ein-/Ausblenden"></th><th class="l" title="Farbe"></th><th class="l" title="Filter / Ereignisse"></th><th class="l">Kurve</th><th data-tip="Wert|Wert am Lineal (Mauszeiger) bzw. an der Markierung">Wert</th>${extra}</tr>`;
  tbody.textContent = '';
  S.rowRefs.clear();
  const ac = axisCurve();
  const frag = document.createDocumentFragment();
  for (const c of S.curves) {
    const tr = document.createElement('tr');
    tr.className = (c.visible ? '' : 'off') + (ac && ac.id === c.id && S.axisMode === 'individual' ? ' active' : '');
    tr.dataset.id = c.id;
    const badges = (c.calc ? `<span class="badge calc" data-tip="Berechnete Kurve|${esc(c.formula)}">ƒ</span>` : '')
      + (c.vf ? '<span class="badge click" data-open="filter" data-tip="Filter aktiv|Angezeigt wird das gefilterte Signal – Klick: Filter bearbeiten">Filter</span>' : '')
      + (c.hlRes ? `<span class="badge hl click" data-open="hl" style="--hl:${c.cfg.hl.color}" data-tip="Ereignisse|${c.hlRes.events.length} Ereignis(se) – Klick: Regel bearbeiten, Liste in der Analyse">⚠ ${c.hlRes.events.length.toLocaleString('de-DE')}</span>` : '');
    tr.innerHTML = `<td class="c0 l"><input type="checkbox" class="eye" ${c.visible ? 'checked' : ''} data-tip="Ein-/ausblenden"></td>`
      + `<td class="c1 l"><input type="color" value="${c.color}" data-tip="Farbe wählen"></td>`
      + `<td class="c1 l cfgs"><button type="button" class="ic flat${c.vf ? ' act' : ''}" data-open="filter" data-tip="Filter|Signal glätten oder Ausreißer entfernen"><svg><use href="#i-wave"/></svg></button>`
      + `<button type="button" class="ic flat${c.hlRes ? ' act' : ''}" data-open="hl" data-tip="Ereignisse|Grenzwerte, Abweichungen oder schnelle Änderungen erkennen und markieren"><svg><use href="#i-alert"/></svg></button></td>`
      + `<td class="name l" data-tip="${esc(c.name)}|Klick: Y-Achse dieser Kurve · Doppelklick: Analyse · Quelle: ${esc(c.files.length > 3 ? c.files.length + ' Dateien' : c.files.join(', '))}">${esc(c.name)}${c.unit ? `<span class="unit">[${esc(c.unit)}]</span>` : ''}${badges}</td>`
      + `<td class="val">–</td>`
      + (S.ana.on
        ? STAT_COLS.map(() => '<td>–</td>').join('')
        : `<td>${c.n.toLocaleString('de-DE')}</td><td>${fmtInterval(c.dt)}</td><td class="l">${c.n ? fmtDT(c.tmin) : '–'}</td><td class="l">${c.n ? fmtDT(c.tmax) : '–'}</td><td>${c.files.length}</td>`);
    const tds = tr.children;
    S.rowRefs.set(c.id, { tr, val: tds[4], stats: S.ana.on ? Array.from(tds).slice(5) : null });
    frag.appendChild(tr);
  }
  tbody.appendChild(frag);
  applyFilter();
  updateRulerUI();
  if (S.ana.on) updateStats();
}

function setVisible(c, on) {
  c.visible = on;
  const hidden = new Set(S.settings.hidden || []);
  if (on) hidden.delete(c.name); else hidden.add(c.name);
  S.settings.hidden = [...hidden];
}

function applyFilter() {
  const f = $('legendFilter').value.trim().toLowerCase();
  for (const c of S.curves) {
    const ref = S.rowRefs.get(c.id);
    if (ref) ref.tr.hidden = !!f && !c.name.toLowerCase().includes(f);
  }
}

$('legendTable').addEventListener('change', (e) => {
  const tr = e.target.closest('tr'); if (!tr) return;
  const c = S.curves[+tr.dataset.id];
  if (e.target.classList.contains('eye')) {
    setVisible(c, e.target.checked);
    saveSettings(); renderLegend(); scheduleBase();
  }
});
$('legendTable').addEventListener('input', (e) => {
  if (e.target.type !== 'color') return;
  const c = S.curves[+e.target.closest('tr').dataset.id];
  c.color = S.settings.colors[c.name] = e.target.value;
  saveSettings(); scheduleBase();
});
$('legendTable').addEventListener('click', (e) => {
  const tr = e.target.closest('tbody tr'); if (!tr) return;
  const c = S.curves[+tr.dataset.id];
  const op = e.target.closest('[data-open]');
  if (op) { openCurveDlg(c.id, op.dataset.open); return; }
  if (!e.target.closest('td.name')) return;
  if (!c.visible) setVisible(c, true);
  S.activeId = c.id;
  if (S.axisMode === 'common') { S.axisMode = S.settings.axisMode = 'individual'; $('selAxis').value = 'individual'; }
  if (DT.open) { DT.id = c.id; $('dCurve').value = c.id; updateDetailSpin(); }
  renderLegend(); scheduleBase();
});
$('legendTable').addEventListener('dblclick', (e) => {
  const td = e.target.closest('td.name'); if (!td) return;
  openDetail(+td.parentElement.dataset.id);
});
$('legendFilter').addEventListener('input', applyFilter);
const bulk = (on) => {
  const f = $('legendFilter').value.trim().toLowerCase();
  for (const c of S.curves) if (!f || c.name.toLowerCase().includes(f)) setVisible(c, on);
  saveSettings(); renderLegend(); scheduleBase();
};
$('btnAllOn').onclick = () => bulk(true);
$('btnAllOff').onclick = () => bulk(false);

/* ------------------------------------------------------------------ Werkzeugleiste */
function setTool(tool) {
  S.tool = tool;
  for (const b of document.querySelectorAll('#chartTools .tool')) b.classList.toggle('on', b.dataset.tool === tool);
  updateHint();
}
function setZoomAxis(ax) {
  S.zoomAxis = ax;
  for (const b of document.querySelectorAll('#chartTools [data-axis]')) b.classList.toggle('on', b.dataset.axis === ax);
  updateHint();
}
function updateHint() {
  const z = { xy: 'X und Y', x: 'nur Zeit (X)', y: 'nur Werte (Y)' }[S.zoomAxis];
  const drag = S.tool === 'zoom' ? `Ziehen: Zoom-Rahmen (${z}) · Shift+Ziehen oder mittlere Maustaste: verschieben`
    : 'Ziehen: verschieben';
  $('hint').textContent = `${drag} · Mausrad: Zoom · Lineal folgt der Maus · Doppelklick: alles anzeigen · F1: Hilfe`;
}

document.querySelectorAll('#chartTools .tool').forEach((b) => { b.onclick = () => setTool(b.dataset.tool); });
document.querySelectorAll('#chartTools [data-axis]').forEach((b) => { b.onclick = () => setZoomAxis(b.dataset.axis); });
$('tbUndo').onclick = undoView;
$('tbFit').onclick = home;
$('tbYAuto').onclick = () => { if (S.yFix) { pushHist(true); S.yFix = null; scheduleBase(); } };

const SPANS = [['15 Minuten', 9e5], ['1 Stunde', 36e5], ['4 Stunden', 144e5], ['8 Stunden', 288e5], ['12 Stunden', 432e5],
  ['1 Tag', D], ['2 Tage', 2 * D], ['1 Woche', 7 * D], ['30 Tage', 30 * D], ['1 Jahr', 365 * D], ['Alle Daten', 0]];
$('spanGrid').innerHTML = SPANS.map(([l, ms]) => `<button type="button" data-ms="${ms}">${l}</button>`).join('');
function showSpan(ms) {
  if (!S.view) return;
  pushHist(true);
  if (!ms) { home(); return; }
  const end = Math.min(S.view.t1, S.full.t1);
  setView(end - ms, end);
}
$('spanGrid').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ms]'); if (!b) return;
  showSpan(+b.dataset.ms);
  closeMenus();
});
const curSpan = () => (S.view ? S.view.t1 - S.view.t0 : 0);
$('tbFirst').onclick = () => { if (S.view) { pushHist(true); setView(S.full.t0, S.full.t0 + curSpan()); } };
$('tbPrev').onclick = () => { if (S.view) { pushHist(true); setView(S.view.t0 - curSpan(), S.view.t1 - curSpan()); } };
$('tbNext').onclick = () => { if (S.view) { pushHist(true); setView(S.view.t0 + curSpan(), S.view.t1 + curSpan()); } };
$('tbLast').onclick = () => { if (S.view) { pushHist(true); setView(S.full.t1 - curSpan(), S.full.t1); } };
S.listeners.push(() => {
  // Zeit-Schaltfläche zeigt nur die Dauer; Von/Bis stehen im Tooltip und im aufgeklappten Menü
  const sp = curSpan(), m = SPANS.find(([, ms]) => ms && Math.abs(ms - sp) < 1000);
  const all = S.view && S.full && Math.abs(S.view.t0 - S.full.t0) < 1000 && Math.abs(S.view.t1 - S.full.t1) < 1000;
  $('tbSpanLbl').textContent = !S.view ? '–' : m && !all ? m[0] : fmtDur(sp);
  $('tbSpan').dataset.tip = S.view ? `Angezeigter Zeitraum|${fmtDT(S.view.t0)} – ${fmtDT(S.view.t1)}\nKlick: Zeitraum eingeben oder Dauer wählen` : 'Angezeigter Zeitraum|Noch keine Daten geladen';
  for (const b of $('spanGrid').children) {
    const ms = +b.dataset.ms;
    b.classList.toggle('sel', ms ? !all && Math.abs(ms - sp) < 1000 : all);
  }
});

$('tbAna').onclick = () => toggleAnalysis();
$('tbHl').onclick = () => openCurveDlg(S.activeId, 'hl');
$('tbFilter').onclick = () => openCurveDlg(S.activeId, 'filter');
$('tbCalc').onclick = openCalc;
$('tbDetail').onclick = () => (DT.open ? closeDetail() : openDetail(S.activeId));
$('selAxis').onchange = () => { S.axisMode = S.settings.axisMode = $('selAxis').value; S.yFix = null; saveSettings(); renderLegend(); scheduleBase(); };

/* Y-Skalierung: automatisch / Gesamtbereich / feste Werte */
const YMODE_LBL = { auto: 'Y automatisch', full: 'Y Gesamtbereich', fixed: 'Y fest' };
function setYMode(mode) {
  S.yMode = S.settings.yMode = YMODE_LBL[mode] ? mode : 'auto';
  S.yFix = null;
  $('tbYScaleLbl').textContent = YMODE_LBL[S.yMode];
  for (const b of document.querySelectorAll('#menuYScale [data-ymode]')) b.classList.toggle('sel', b.dataset.ymode === S.yMode);
  saveSettings(); scheduleBase();
}
$('menuYScale').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ymode]'); if (!b) return;
  closeMenus();
  if (b.dataset.ymode === 'fixed') openYDlg(); else { pushHist(true); setYMode(b.dataset.ymode); }
});
function yRows() {
  return S.axisMode === 'common' ? [{ key: '__common', name: 'Gemeinsame Y-Achse', color: '#111', r: S._commonY }]
    : visCurves().map((c) => ({ key: c.name, name: c.name + (c.unit ? ` [${c.unit}]` : ''), color: c.color, r: c._y }));
}
function openYDlg() {
  if (!S.curves.length) { setStatus('Bitte zuerst Daten laden.'); return; }
  const yr = S.settings.yRanges || {};
  $('yTable').tBodies[0].innerHTML = yRows().map((x) => {
    const f = yr[x.key] || {};
    return `<tr data-key="${esc(x.key)}"><td class="l"><span class="sw" style="background:${x.color}"></span>${esc(x.name)}</td>`
      + `<td><input class="ymin" value="${f.min != null ? numStr(f.min) : ''}" placeholder="${x.r ? fmtNum(x.r.min) : ''}"></td>`
      + `<td><input class="ymax" value="${f.max != null ? numStr(f.max) : ''}" placeholder="${x.r ? fmtNum(x.r.max) : ''}"></td></tr>`;
  }).join('') || '<tr><td class="muted l" colspan="3">Keine sichtbaren Kurven.</td></tr>';
  $('yDlg').showModal();
}
$('yFromView').onclick = () => {
  const rows = new Map(yRows().map((x) => [x.key, x.r]));
  for (const tr of $('yTable').tBodies[0].rows) {
    const r = rows.get(tr.dataset.key); if (!r) continue;
    const st = niceStep(r.max - r.min, 50);                      // auf „glatte“ Werte runden
    tr.querySelector('.ymin').value = numStr(+(Math.floor(r.min / st) * st).toPrecision(12));
    tr.querySelector('.ymax').value = numStr(+(Math.ceil(r.max / st) * st).toPrecision(12));
  }
};
$('yClear').onclick = () => { for (const i of $('yTable').querySelectorAll('input')) i.value = ''; };
$('yDlg').addEventListener('close', () => {
  if ($('yDlg').returnValue !== 'ok') return;
  const yr = { ...(S.settings.yRanges || {}) };
  let bad = 0;
  for (const tr of $('yTable').tBodies[0].rows) {
    if (!tr.dataset.key) continue;
    const mn = parseNum(tr.querySelector('.ymin').value), mx = parseNum(tr.querySelector('.ymax').value);
    if (mn == null && mx == null) { delete yr[tr.dataset.key]; continue; }
    if (mn != null && mx != null && mn >= mx) { bad++; continue; }
    yr[tr.dataset.key] = { min: mn, max: mx };
  }
  S.settings.yRanges = yr;
  pushHist(true);
  setYMode('fixed');
  if (bad) setStatus(`${bad} Eintrag/Einträge ignoriert: Minimum muss kleiner als Maximum sein.`);
});

const OPT_MAP = { optGaps: 'gaps', optStep: 'step', optPoints: 'points', optRaw: 'raw', optBands: 'bands' };
for (const [id, key] of Object.entries(OPT_MAP)) {
  $(id).onchange = () => { S.opt[key] = $(id).checked; S.settings.opt = { ...S.opt }; saveSettings(); scheduleBase(); };
}

// Aufklappmenüs
function closeMenus(except) { for (const m of document.querySelectorAll('.menu')) if (m !== except) m.hidden = true; }
for (const [btn, menu] of [['tbSpan', 'menuSpan'], ['tbView', 'menuView'], ['tbYScale', 'menuYScale'], ['tbImg', 'menuImg'], ['btnWs', 'menuWs']]) {
  $(btn).onclick = (e) => { e.stopPropagation(); const m = $(menu); closeMenus(m); m.hidden = !m.hidden; };
}
document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) closeMenus(); });

// Bild
$('imgCopy').onclick = () => {
  closeMenus();
  if (!S.view) return;
  composeImage().toBlob((blob) => {
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
      () => setStatus('Diagramm als Bild in die Zwischenablage kopiert.'),
      () => setStatus('Kopieren nicht möglich – bitte „Als PNG speichern“ verwenden.'));
  }, 'image/png');
};
$('imgSave').onclick = async () => {
  closeMenus();
  if (!S.view) return;
  const data = composeImage().toDataURL('image/png').split(',')[1];
  const stamp = toInput(S.view.t0).replace(/[-:]/g, '').replace('T', '_').slice(0, 13);
  try {
    const r = await api('/api/save', { filename: `Trend_${stamp}.png`, content: data, kind: 'png', initialDir: S.settings.exportDir || null });
    if (r.path) setStatus('Bild gespeichert: ' + r.path);
  } catch (e) {
    const a = document.createElement('a');
    a.href = 'data:image/png;base64,' + data; a.download = `Trend_${stamp}.png`; a.click();
  }
};

/* ------------------------------------------------------------------ Tastatur, Splitter, Sonstiges */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('curveDlg').open) { $('curveDlg').close(); return; }
  if (e.target.matches('input, select, textarea') || document.querySelector('dialog[open]:not(#curveDlg)')) return;
  if (e.key === 'F1' || e.key === '?') { openHelp(); e.preventDefault(); return; }
  if (e.ctrlKey && (e.key === 'z' || e.key === 'Z')) { undoView(); e.preventDefault(); return; }
  if (!S.view) return;
  const { t0, t1 } = S.view, span = t1 - t0;
  switch (e.key) {
    case 'ArrowLeft': setView(t0 - span * 0.1, t1 - span * 0.1); break;
    case 'ArrowRight': setView(t0 + span * 0.1, t1 + span * 0.1); break;
    case '+': pushHist(); setView(t0 + span * 0.15, t1 - span * 0.15); break;
    case '-': pushHist(); setView(t0 - span * 0.2, t1 + span * 0.2); break;
    case 'Home': home(); break;
    case 'Backspace': undoView(); break;
    case 'a': case 'A': toggleAnalysis(); break;
    case 'd': case 'D': if (DT.open) closeDetail(); else openDetail(S.activeId); break;
    case 'z': case 'Z': setTool('zoom'); break;
    case 'h': case 'H': setTool('pan'); break;
    case 'x': case 'X': setZoomAxis('x'); break;
    case 'y': case 'Y': setZoomAxis('y'); break;
    case 'Escape': S.pinT = null; closeMenus(); scheduleOver(); break;
    default: return;
  }
  e.preventDefault();
});

$('splitter').addEventListener('pointerdown', (e) => {
  const sp = $('splitter'), wrap = $('chartWrap');
  sp.setPointerCapture(e.pointerId);
  const y0 = e.clientY, h0 = wrap.getBoundingClientRect().height;
  const move = (ev) => { wrap.style.height = clamp(h0 + ev.clientY - y0, 180, window.innerHeight - 160) + 'px'; };
  const up = () => {
    sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up);
    if (!document.fullscreenElement) { S.settings.chartH = parseInt(wrap.style.height, 10); saveSettings(); }
  };
  sp.addEventListener('pointermove', move); sp.addEventListener('pointerup', up);
});

$('btnFolder').onclick = chooseFolder;
$('folderPath').addEventListener('keydown', (e) => { if (e.key === 'Enter') openFolder($('folderPath').value); });
$('btnReload').onclick = () => openFolder($('folderPath').value || S.settings.lastFolder);
$('chkRecursive').onchange = () => { if ($('folderPath').value) openFolder($('folderPath').value); };
$('btnExport').onclick = openExport;
$('btnFull').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
};
document.addEventListener('fullscreenchange', () => {
  const wrap = $('chartWrap');
  if (document.fullscreenElement) wrap.style.height = Math.round(window.innerHeight * 0.66) + 'px';
  else wrap.style.height = S.settings.chartH ? S.settings.chartH + 'px' : '';
});
for (const id of ['viewFrom', 'viewTo']) {
  $(id).addEventListener('change', () => {
    const a = fromInput($('viewFrom').value), b = fromInput($('viewTo').value);
    if (a != null && b != null && b > a) { pushHist(true); setView(a, b); }
  });
}
for (const id of ['anaA', 'anaB']) {
  $(id).addEventListener('change', () => {
    const a = fromInput($('anaA').value), b = fromInput($('anaB').value);
    if (a != null) S.ana.a = a;
    if (b != null) S.ana.b = b;
    clampAna(); scheduleOver(); scheduleStats();
  });
}
$('btnAnaZoom').onclick = () => {
  const span = Math.abs(S.ana.b - S.ana.a);
  pushHist(true);
  setView(Math.min(S.ana.a, S.ana.b) - span * 0.05, Math.max(S.ana.a, S.ana.b) + span * 0.05);
};
$('btnAnaCopy').onclick = copyStats;

$('btnFiles').onclick = openFiles;
$('btnReport').onclick = openReport;
$('btnHelp').onclick = openHelp;
$('emptyFolder').onclick = chooseFolder;
$('emptyTour').onclick = startTour;

/* ------------------------------------------------------------------ Arbeitsstand */
function workspaceData() {
  return {
    app: 'SeriesTrace', format: 1, saved: new Date().toISOString(),
    folder: S.settings.lastFolder, recursive: !!S.settings.recursive, folderCfg: folderCfg(),
    view: S.view, ana: S.ana.on ? { a: S.ana.a, b: S.ana.b } : null, pinT: S.pinT, yFix: S.yFix,
    axisMode: S.axisMode, yMode: S.yMode, yRanges: S.settings.yRanges || {}, opt: S.opt, active: (S.curves.find((c) => c.id === S.activeId) || {}).name || null,
    hidden: S.settings.hidden, colors: S.settings.colors, curveCfg: S.settings.curveCfg, calc: (S.settings.calc || []).map(({ name, unit, formula }) => ({ name, unit, formula })),
    export: S.settings.export,
  };
}
$('wsSave').onclick = async () => {
  closeMenus();
  if (!S.settings.lastFolder) { setStatus('Bitte zuerst einen Ordner öffnen.'); return; }
  const base = (S.settings.lastFolder.split(/[\\/]/).pop() || 'Arbeitsstand').replace(/[^\wäöüÄÖÜß -]+/g, '');
  try {
    const r = await api('/api/save', { filename: `${base}.seriestrace`, content: JSON.stringify(workspaceData(), null, 1), kind: 'seriestrace', initialDir: S.settings.exportDir || null });
    if (r.path) toast('Arbeitsstand gespeichert', r.path);
  } catch (e) { setStatus('Speichern fehlgeschlagen: ' + e.message); }
};
$('wsOpen').onclick = async () => {
  closeMenus();
  try {
    const r = await api('/api/open_file', { kind: 'seriestrace', initialDir: S.settings.exportDir || null });
    if (!r.path) return;
    const w = JSON.parse(r.content);
    if (w.app !== 'SeriesTrace') throw new Error('Keine SeriesTrace-Datei');
    Object.assign(S.settings, { hidden: w.hidden || [], colors: { ...S.settings.colors, ...w.colors }, curveCfg: { ...S.settings.curveCfg, ...w.curveCfg },
      calc: w.calc || [], recursive: w.recursive, axisMode: w.axisMode || 'individual', opt: w.opt || S.opt });
    if (w.export) S.settings.export = w.export;
    S.settings.folders = S.settings.folders || {};
    if (w.folderCfg) S.settings.folders[w.folder] = w.folderCfg;
    S.axisMode = S.settings.axisMode; $('selAxis').value = S.axisMode;
    if (w.yRanges) S.settings.yRanges = w.yRanges;
    setYMode(w.yMode || 'auto');
    Object.assign(S.opt, S.settings.opt);
    for (const [id, key] of Object.entries(OPT_MAP)) $(id).checked = !!S.opt[key];
    $('chkRecursive').checked = !!w.recursive;
    S.view = null;
    await openFolder(w.folder);
    if (w.view && S.full) { S.yFix = w.yFix || null; setView(w.view.t0, w.view.t1); }
    if (w.active) { const c = S.curves.find((x) => x.name === w.active); if (c) S.activeId = c.id; }
    if (w.ana) { toggleAnalysis(true); S.ana.a = w.ana.a; S.ana.b = w.ana.b; clampAna(); scheduleStats(); } else if (S.ana.on) toggleAnalysis(false);
    S.pinT = w.pinT ?? null;
    renderLegend(); scheduleBase();
    toast('Arbeitsstand geöffnet', r.path);
  } catch (e) { setStatus('Öffnen fehlgeschlagen: ' + e.message); }
};

/* ------------------------------------------------------------------ Start */
new ResizeObserver(resize).observe($('chartWrap'));
setInterval(() => api('/api/heartbeat', {}).catch(() => {}), 30000);
api('/api/heartbeat', {}).catch(() => {});
window.addEventListener('pagehide', () => navigator.sendBeacon('/api/bye'));
updateHint();
document.body.classList.add('no-data');

(async () => {
  try { S.settings = Object.assign(S.settings, await api('/api/settings')); } catch (e) { /* Standardwerte */ }
  api('/api/info').then((i) => { $('version').textContent = `${i.name} ${i.version}`; if (i.system) SYS = i.system; }).catch(() => {});
  S.settings.colors = S.settings.colors || {};
  S.settings.curveCfg = S.settings.curveCfg || {};
  S.axisMode = S.settings.axisMode || 'individual';
  Object.assign(S.opt, S.settings.opt || {});
  for (const [id, key] of Object.entries(OPT_MAP)) $(id).checked = !!S.opt[key];
  $('selAxis').value = S.axisMode;
  setYMode(S.settings.yMode || 'auto');
  setDecimals(S.settings.decimals);
  $('chkRecursive').checked = !!S.settings.recursive;
  if (S.settings.chartH) $('chartWrap').style.height = S.settings.chartH + 'px';
  // Beim Start wird bewusst kein Ordner geöffnet – der zuletzt verwendete dient nur als Startpunkt im Ordnerdialog
  S.settings.prevFolder = S.settings.lastFolder || S.settings.prevFolder || null;
  S.settings.lastFolder = null;
  const startFolder = S.settings.openOnStart;      // nur per Kommandozeile „--folder“
  delete S.settings.openOnStart;
  saveSettings();
  if (startFolder) { $('folderPath').value = startFolder; await openFolder(startFolder); }
  if (!S.settings.onboarded) setTimeout(startTour, 400);
})();
