// SPDX-License-Identifier: MIT
/* SeriesTrace – loading, legend, range analysis, toolbar, start */
'use strict';

let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api('/api/settings', S.settings).catch(() => {}), 400);
}

/* ------------------------------------------------------------------ loading */
async function chooseFolder() {
  try {
    const r = await api('/api/choose_folder', { initial: $('folderPath').value || S.settings.lastFolder || S.settings.prevFolder || null });
    if (r.path) { $('folderPath').value = r.path; await openFolder(r.path); }
  } catch (e) { setStatus(e.message + T('main.pfadBitteObenEintragen')); }
}

async function openFolder(folder) {
  folder = (folder || '').trim();
  if (!folder) return;
  const recursive = $('chkRecursive').checked;
  setStatus(T('main.leseCsvDateien'));
  let cancelled = false;
  Busy.show(T('main.datenWerdenGeladen'), T('main.ordnerWirdDurchsucht'), true, 120, () => {
    cancelled = true;
    api('/api/cancel', {}).catch(() => {});
  });
  let polling = true;
  const poll = async () => {
    while (polling) {
      try {
        const p = await api('/api/progress');
        if (polling && p.active) {
          Busy.progress(p.pct * 0.82, p.phase === 'merge' ? T('main.kurvenWerdenZusammengefuehrt')
            : p.count ? T('main.dateiVon', { index: p.index, count: p.count, file: p.file }) : T('main.ordnerWirdDurchsucht'));
        }
      } catch (e) { /* ignore */ }
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  poll();
  try {
    const fc = folderCfg(folder);
    const res = await api('/api/open', { folder, recursive, options: fc.options, exclude: fc.exclude, pattern: fc.pattern,
      perf: S.settings.perf || null, storage: storageSettings() })
      .finally(() => { polling = false; });
    if (res.cancelled || cancelled) { onLoadCancelled(); return; }

    // prepare the new curves first; S.curves is only replaced once everything is transferred (cancel possible)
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

    // transfer: curves with a common time axis (same tkey) fetch the time values only once
    let done = 0, doneVals = 0;
    const totalVals = curves.reduce((s, c) => s + c.n, 0) || 1;
    Busy.progress(82, T('main.kurvenWerdenUebertragen'));
    const getPart = async (id, part) => {
      const buf = await (await fetch(`/api/series?id=${id}&part=${part}`, { headers: authHeaders() })).arrayBuffer();
      return new Float64Array(buf, 8, new DataView(buf).getUint32(0, true));
    };
    const timeAxes = new Map();
    const axisOf = (c) => {
      if (!timeAxes.has(c.tkey)) timeAxes.set(c.tkey, getPart(c.id, 't'));
      return timeAxes.get(c.tkey);
    };
    const queue = curves.filter((c) => !c.lazy);   // work-file curves: only windows, fetched by Lazy.init()
    const worker = async () => {
      while (queue.length && !cancelled) {
        const c = queue.shift();
        [c.t, c.v] = await Promise.all([axisOf(c), getPart(c.id, 'v')]);
        done++; doneVals += c.n;
        Busy.progress(82 + 14 * doneVals / totalVals, T('main.kurveVon', { done, p1: curves.length, name: c.name }));
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (!cancelled && curves.some((c) => c.lazy)) {
      Busy.progress(95, T('load.overview'));
      Lazy.clear();
      await Lazy.init(curves);
    }
    if (cancelled) { onLoadCancelled(); return; }
    S.storage = res.storage || 'memory';
    showStorageInfo(res);
    S.curves = curves;
    S.files = res.files;
    S.settings.lastFolder = S.settings.prevFolder = res.folder;
    S.settings.recursive = recursive;
    $('folderPath').value = res.folder;
    Busy.progress(96, T('main.filterUndBerechnungen'));
    // filters and events in the calculation thread (with “several cores”: several curves at once)
    await Promise.all(S.curves.map((c) => filterCurve(c)));
    applyCalcCurves();
    await recomputeHighlightsAsync();

    const withData = S.curves.filter((c) => c.n > 0);
    if (withData.length) {
      const t0 = Math.min(...withData.map((c) => c.tmin)), t1 = Math.max(...withData.map((c) => c.tmax));
      const keep = S.view && S.full && S.view.t1 > t0 && S.view.t0 < t1;
      S.full = { t0, t1: t1 > t0 ? t1 : t0 + 1000 };
      if (!keep) { S.view = { ...S.full }; S.yFix = null; S.hist = []; Motion.reveal(); }
    } else { S.full = null; S.view = null; }
    if (!S.curves.find((c) => c.id === S.activeId && c.visible)) S.activeId = null;
    S.pinT = null;
    if (S.ana.on && S.full) clampAna();
    for (const f of S.listeners) f();            // update time display, navigator etc.
    if (typeof Live !== 'undefined') Live.afterLoad();   // live mode keeps polling the new data

    const total = S.curves.reduce((s, c) => s + (c.calc ? 0 : c.n), 0);
    const usedFiles = S.files.filter((f) => !f.excluded);
    const errs = usedFiles.filter((f) => f.error).length, conf = S.curves.filter((c) => c.conflicts).length;
    setStatus(T('main.dateiEnKurveN', { p0: usedFiles.length, p1: S.curves.length, p2: total.toLocaleString(LOCALE), p3: String(res.seconds).replace('.', ',') })
      + (errs ? T('main.dateiEnNichtLesbar', { errs }) : '') + (conf ? T('main.kurveNMitWiderspruechlichen', { conf }) : '')
      + (S.files.length === 0 ? T('main.keineCsvDateienIm') : '')
      + (res.storage === 'disk' ? ' · ' + S.storageText.split(' – ')[1] : ''));
    $('empty').hidden = S.curves.length > 0;
    document.body.classList.toggle('no-data', !S.curves.length);
    if (!S.curves.length) {
      $('empty').querySelector('.empty-title').textContent = S.files.length ? T('main.keineKurvenErkannt') : T('main.keineCsvDateienGefunden');
      $('empty').querySelector('.muted').textContent = S.files.length
        ? T('main.ueberDateienLassenSich') : T('main.bitteEinenAnderenOrdner');
    }
    saveSettings();
    renderLegend();
    updateRangeUI();
    scheduleBase();
    scheduleStats();
    if (DT.open) { fillDetailSelect(); updateDetailSpin(); }
  } catch (e) {
    setStatus(T('main.fehler') + e.message);
    toast(T('main.ordnerKonnteNichtGeladen'), e.message);
  } finally {
    polling = false;
    Busy.hide();
  }
}

function onLoadCancelled() {
  $('folderPath').value = S.settings.lastFolder || '';
  setStatus(S.curves.length ? T('main.ladenAbgebrochenDerBisherige') : T('main.ladenAbgebrochen2'));
  toast(T('main.ladenAbgebrochen'), S.curves.length ? T('main.derBisherigeStandBleibt') : '');
}

/* ------------------------------------------------------------------ settings (performance) */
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
  const mem = SYS.memAvailable ? T('main.freierArbeitsspeicherGb', { p0: (SYS.memAvailable / 2 ** 30).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) }) : '';
  let used;
  if (!on) used = T('main.genutztWird1Kern');
  else {
    const n = effectiveCores(req), capped = parseInt(req, 10) > n;
    used = T('main.genutztWerden', { n, p1: n === 1 ? T('main.kern') : T('main.kerne') })
      + (!req ? T('main.automatischHaelfte') : capped ? T('main.begrenztMindestensEinKern') : '')
      + (n < 2 ? T('main.beiNurEinemNutzbaren') : '');
  }
  $('setInfo').innerHTML = T('main.dieserRechner', { cores: SYS.cores, p1: SYS.cores === 1 ? T('main.kern') : T('main.kerne'), mem, used });
}
function updateDecInfo() {
  const keep = DECIMALS;
  setDecimals($('setDec').value);
  $('setDecInfo').innerHTML = T('main.beispielMesswert', { p0: fmtNum(12.3456789), p1: fmtNum(1234.56789), p2: fmtNum(0.0123456) })
    + T('main.berechnetZBMittelwert', { p0: fmtCalc(12.3456789), p1: fmtCalc(1234.56789), p2: fmtCalc(0.0123456) });
  DECIMALS = keep;
}
/** Number of calculation threads: 1 (background) or – with “several cores” – as for loading */
function applyPoolSize() {
  const p = S.settings.perf || {};
  Compute.setSize(p.parallel ? effectiveCores(p.cores) : 1);
}
async function openSettings() {
  try { SYS = (await api('/api/info')).system || SYS; } catch (e) { /* last known values */ }
  const p = S.settings.perf || {};
  $('setPar').checked = !!p.parallel;
  $('setCores').value = p.cores || '';
  $('setDec').value = S.settings.decimals ?? '';
  $('setMotion').value = S.settings.motion || 'auto';
  $('setLang').innerHTML = I18N.languages().map((c) => `<option value="${esc(c)}">${esc((LANG[c] && LANG[c]['lang.name']) || c)}</option>`).join('');
  $('setLang').value = I18N.current;
  const st = storageSettings();
  $('setStoreMode').value = st.mode;
  $('setStoreGb').value = st.limitGb ?? '';
  $('setStoreRam').value = st.ramShare ?? '';
  updateStoreInfo();
  updateMotionInfo();
  updateSetInfo();
  updateDecInfo();
  $('setDlg').showModal();
}
$('btnSettings').onclick = openSettings;
$('setPar').onchange = updateSetInfo;
$('setCores').oninput = updateSetInfo;
$('setDec').onchange = updateDecInfo;
$('setMotion').onchange = updateMotionInfo;
for (const id of ['setStoreMode', 'setStoreGb', 'setStoreRam']) $(id).addEventListener('input', updateStoreInfo);

/* ------------------------------------------------------------------ work file (large data sets) */
/** Stored work-file settings with defaults: mode auto, 1 GB, 30 % of free memory (null = threshold off) */
function storageSettings() {
  const s = S.settings.storage || {};
  return { mode: s.mode || 'auto', limitGb: s.limitGb === undefined ? 1 : s.limitGb, ramShare: s.ramShare === undefined ? 30 : s.ramShare };
}
const fmtGb = (bytes) => T('main.gb', { p0: (bytes / 1024 ** 3).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) });
/** Info line in the settings: from which data size the work file would be used right now */
function updateStoreInfo() {
  const mode = $('setStoreMode').value, gb = parseFloat($('setStoreGb').value), pct = parseFloat($('setStoreRam').value);
  $('setStoreGb').disabled = $('setStoreRam').disabled = mode !== 'auto';
  if (mode !== 'auto') { $('setStoreInfo').textContent = T(mode === 'never' ? 'storage.info.never' : 'storage.info.always'); return; }
  const free = SYS && SYS.memAvailable, byGb = gb > 0 ? gb * 1024 ** 3 : Infinity, byRam = pct > 0 && free ? free * pct / 100 : Infinity;
  const at = Math.min(byGb, byRam);
  const rule = at === Infinity ? T('storage.rule.none') : byGb <= byRam ? T('storage.rule.limit') : T('storage.rule.ram', { pct });
  $('setStoreInfo').innerHTML = T('storage.info', { free: free ? fmtGb(free) : '–', at: at === Infinity ? '–' : fmtGb(at), rule: esc(rule) });
}
/** Status line after loading: memory or work file (and why) */
function showStorageInfo(res) {
  const st = storageSettings();
  const reason = res.storage !== 'disk' ? ''
    : res.storageReason === 'limit' ? T('storage.reason.limit', { gb: st.limitGb })
      : res.storageReason === 'ram' ? T('storage.reason.ram', { pct: st.ramShare })
        : res.storageReason === 'always' ? T('storage.reason.always') : '';
  S.storageText = T('storage.status', { files: res.files.filter((f) => !f.excluded).length, curves: res.curves.length,
    mode: T(res.storage === 'disk' ? 'storage.disk' : 'storage.memory'), reason });
}
/** Info in the settings: system default, graphics, drawing time */
function updateMotionInfo() {
  const g = GPU.info.done ? GPU.info : GPU.detect(), ms = Motion.drawMs();
  const gfx = g.software
    ? T('main.ohneGrafikkarteSoftwareDarstellung', { p0: g.name ? ': ' + esc(g.name) : '' })
    : T('main.webgl', { p0: esc(g.name || T('main.grafikkarte')), webgl: g.webgl, p2: g.webgpu ? T('main.webgpu') : '' });
  const keep = Motion.mode; Motion.setMode($('setMotion').value);
  const on = Motion.enabled(); Motion.setMode(keep);
  $('setMotionInfo').innerHTML = T('main.windowsAnimationseffekte', { p0: Motion.systemAllows() ? 'an' : 'aus' })
    + T('main.grafik', { gfx })
    + (ms != null ? T('main.zeichnenDesDiagrammsMs', { p0: ms < 1 ? '< 1' : Math.round(ms), p1: ms > 45 ? ' (langsam)' : '' }) : '')
    + T('main.animationenSindDamit', { p0: on ? 'an' : 'aus' });
}
$('setDlg').addEventListener('close', () => {
  if ($('setDlg').returnValue !== 'ok') return;
  const c = parseInt($('setCores').value, 10);
  S.settings.perf = { parallel: $('setPar').checked, cores: c > 0 ? c : null };
  S.settings.decimals = $('setDec').value === '' ? null : +$('setDec').value;
  S.settings.motion = $('setMotion').value === 'auto' ? null : $('setMotion').value;
  const num = (id) => { const x = parseFloat($(id).value); return x > 0 ? x : null; };
  S.settings.storage = { mode: $('setStoreMode').value, limitGb: num('setStoreGb'), ramShare: num('setStoreRam') };
  const lang = $('setLang').value;
  if (lang && lang !== I18N.current) {             // other language: store it and reload the page
    S.settings.language = lang;
    try { localStorage.setItem('st-lang', lang); } catch (e) { /* storage unavailable */ }
    api('/api/settings', S.settings).catch(() => {}).finally(() => location.reload());
    return;
  }
  Motion.setMode(S.settings.motion);
  applyPoolSize();
  setDecimals(S.settings.decimals);
  saveSettings();
  renderLegend(); updateStats(); updateDetailSoon(); scheduleOver();
  setStatus(S.settings.perf.parallel ? T('main.mehrereKerneFuerBerechnungen', { p0: effectiveCores(S.settings.perf.cores) }) : T('main.einlesenUndBerechnungenAuf'));
});

/* ------------------------------------------------------------------ range analysis */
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
  $('anaDur').textContent = T('main.dauer', { p0: fmtDT(a), p1: fmtDT(b), p2: fmtDur(b - a) });
}

function calcStats(c, a, b) {
  if (Lazy.isBig(c)) return Lazy.bigStats(c);     // range too large to load: calculated block by block
  c = Lazy.pick(c);                              // work-file curves: original values (see Lazy.prepare)
  if (!c || !c.t) return null;
  return Filters.stats(c.t, dv(c), lb(c.t, a), ub(c.t, b), false);
}

const STAT_COLS = [            // [key, column name, explanation, calculated (one more decimal place)]
  ['n', T('main.anzahl'), T('main.anzahlMesswerteZwischenDen')],
  ['mn', T('detail.minimum'), T('main.kleinsterWertImBereich')],
  ['mx', T('detail.maximum'), T('main.groessterWertImBereich')],
  ['range', T('detail.spannweite'), T('main.maximumMinimum')],
  ['mean', T('detail.mittelwert'), T('main.arithmetischerMittelwertSummeDer'), true],
  ['median', T('detail.median'), T('main.mittlererWertDerSortierten'), true],
  ['std', T('main.stdAbw'), T('main.empirischeStandardabweichungN1'), true],
  ['tw', T('main.zeitgewMittel'), T('main.zeitgewichteterMittelwertTrapezregelSinn'), true],
  ['first', T('main.startwert'), T('main.ersterWertImBereich')], ['last', T('main.endwert'), T('main.letzterWertImBereich')],
  ['delta', T('main.endeStart'), T('main.endwertStartwertZB')],
];

let statsTimer = 0;
function scheduleStats() {
  if (!S.ana.on) return;
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => { updateStats(); updateDetailSoon(); }, 60);
}
/** Range analysis: key figures per curve – large ranges in the calculation thread (in parallel per curve) */
let statsGen = 0;
async function updateStats() {
  if (!S.ana.on) return;
  const a = Math.min(S.ana.a, S.ana.b), b = Math.max(S.ana.a, S.ana.b), gen = ++statsGen;
  const fill = (c, st) => {
    S.stats.set(c.id, st);
    const ref = S.rowRefs.get(c.id);
    if (!ref || !ref.stats) return;
    STAT_COLS.forEach(([k], i) => {
      const td = ref.stats[i];
      if (!st) { td.textContent = '–'; td.title = ''; return; }
      td.textContent = k === 'n' ? st.n.toLocaleString(LOCALE) : STAT_COLS[i][3] ? fmtCalc(st[k]) : fmtNum(st[k]);
      td.title = k === 'mn' ? T('main.atTime', { t: fmtDT(st.mnT) }) : k === 'mx' ? T('main.atTime', { t: fmtDT(st.mxT) }) : '';
    });
  };
  S.stats.clear();
  const ld = Loading.start(document.querySelector('.legend .table-wrap'));   // range statistics are being calculated
  try {
  await Promise.all(S.curves.map(async (c0) => {
    if (!c0.visible || !c0.t) { fill(c0, null); return; }
    let c;
    try { c = await Lazy.rangeCurve(c0, a, b); } catch (err) {
      if (!err.tooMany) throw err;
      // too large to load at once: block by block on the calculation threads
      try {
        const st = await Big.cachedStats(c0, a, b, () => gen !== statsGen);
        if (gen !== statsGen) return;
        fill(c0, st);
        const ref = S.rowRefs.get(c0.id);
        if (ref && ref.stats) ref.stats[0].title = T('big.statsTip');
      } catch (e) { if (!Compute.isCancel(e)) throw e; }
      return;
    }
    if (gen !== statsGen) return;
    const v = dv(c), lo = lb(c.t, a), hi = ub(c.t, b);
    if (hi - lo <= 200000) { fill(c, Filters.stats(c.t, v, lo, hi, false)); return; }
    const ts = c.t.slice(lo, hi), vs = v.slice(lo, hi);
    try {
      const st = await Compute.run('s' + c.id, 'stats', { t: ts, v: vs, withSorted: false }, [ts, vs]);
      if (gen === statsGen) fill(c, st);
    } catch (err) { if (!Compute.isCancel(err)) throw err; }
  }));
  } finally { if (gen === statsGen) ld.done(); }
}

function copyStats() {
  const a = Math.min(S.ana.a, S.ana.b), b = Math.max(S.ana.a, S.ana.b);
  const num = (x) => (x == null || !isFinite(x) ? '' : String(+x.toPrecision(12)).replace('.', ','));
  const lines = [T('main.analysebereichDauer', { p0: fmtDT(a), p1: fmtDT(b), p2: fmtDur(b - a) }), '',
    [T('chart.kurve'), T('main.einheit'), T('detail.filter'), ...STAT_COLS.map((c) => c[1]), T('main.zeitpunktMinimum'), T('main.zeitpunktMaximum')].join('\t')];
  for (const c of S.curves) {
    const st = S.stats.get(c.id);
    if (!st) continue;
    const txt = (x) => csvSafeText(x).replace(/[\t\r\n]+/g, ' ');           // Excel: no formulas, no line breaks
    lines.push([txt(c.name), txt(c.unit || ''), c.vf ? 'ja' : '', ...STAT_COLS.map(([k]) => num(st[k])), fmtDT(st.mnT), fmtDT(st.mxT)].join('\t'));
  }
  navigator.clipboard.writeText(lines.join('\r\n')).then(
    () => setStatus(T('main.statistikInDieZwischenablage')),
    () => setStatus(T('main.kopierenNichtMoeglich')));
}

/* ------------------------------------------------------------------ legend */
function renderLegend() {
  const thead = $('legendTable').tHead, tbody = $('legendTable').tBodies[0];
  const extra = S.ana.on
    ? STAT_COLS.map(([, l, tip]) => `<th data-tip="${esc(l)}|${esc(tip)}">${l}</th>`).join('')
    : T('main.werteIntervallErsterZeitstempel');
  thead.innerHTML = T('main.kurveWert', { extra });
  tbody.textContent = '';
  S.rowRefs.clear();
  const ac = axisCurve();
  const frag = document.createDocumentFragment();
  for (const c of S.curves) {
    const tr = document.createElement('tr');
    tr.className = (c.visible ? '' : 'off') + (ac && ac.id === c.id && S.axisMode === 'individual' ? ' active' : '');
    tr.dataset.id = c.id;
    tr.draggable = true;                              // drag into the chart: choose the pane
    const pIdx = paneIndexOf(c);
    // events: memory curves count their own events; work-file curves the total of the whole curve (evTotal,
    // counted block by block), not the events of the window that the chart holds
    const evOn = c.lazy ? !!c.evTotal : !!c.hlRes;
    const evN = c.lazy ? (c.evTotal ? c.evTotal.n : null) : (c.hlRes ? c.hlRes.events.length : null);
    const badges = (pIdx ? T('main.bereich', { pIdx, p1: pIdx }) : '')
      + (c.calc ? `<span class="badge calc" data-tip="${esc(T('main.tip.calcCurve', { formula: c.formula }))}">ƒ</span>` : '')
      + (c.vf ? T('main.filter') : '')
      + (evOn ? `<span class="badge hl click" data-open="hl" style="--hl:${c.cfg.hl.color}" data-tip="${esc(evN == null ? T('main.tip.eventsCounting') : T('main.tip.events', { n: evN.toLocaleString(LOCALE) }))}">⚠ ${evN == null ? '…' : evN.toLocaleString(LOCALE)}</span>` : '');
    const src = c.files.length > 3 ? c.files.length + T('main.dateien') : c.files.join(', ');
    tr.innerHTML = `<td class="c0 l"><input type="checkbox" class="eye" ${c.visible ? 'checked' : ''} data-tip="${esc(T('main.tip.visible'))}"></td>`
      + `<td class="c1 l"><input type="color" value="${c.color}" data-tip="${esc(T('main.tip.color'))}"></td>`
      + `<td class="c1 l cfgs"><button type="button" class="ic flat${c.vf ? ' act' : ''}" data-open="filter" data-tip="${esc(T('main.tip.filter'))}"><svg><use href="#i-wave"/></svg></button>`
      + `<button type="button" class="ic flat${evOn || hasHl(c) ? ' act' : ''}" data-open="hl" data-tip="${esc(T('main.tip.hl'))}"><svg><use href="#i-alert"/></svg></button></td>`
      + `<td class="name l" data-tip="${esc(T('main.tip.name', { name: c.name, src }))}">${esc(c.name)}${c.unit ? `<span class="unit">[${esc(c.unit)}]</span>` : ''}${badges}</td>`
      + `<td class="val">–</td>`
      + (S.ana.on
        ? STAT_COLS.map(() => '<td>–</td>').join('')
        : `<td>${c.n.toLocaleString(LOCALE)}</td><td>${fmtInterval(c.dt)}</td><td class="l">${c.n ? fmtDT(c.tmin) : '–'}</td><td class="l">${c.n ? fmtDT(c.tmax) : '–'}</td><td>${c.files.length}</td>`);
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
  if (c.visible !== on) Motion.fade(c, on);
  c.visible = on;
  if (on && c.lazy) Lazy.schedule();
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

/* ------------------------------------------------------------------ toolbar */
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
  const z = { xy: T('main.xUndY'), x: T('main.nurZeitX'), y: T('main.nurWerteY') }[S.zoomAxis];
  const drag = S.tool === 'zoom' ? T('main.ziehenZoomRahmenShift', { z })
    : T('main.ziehenVerschieben');
  $('hint').textContent = T('main.mausradZoomLinealFolgt', { drag });
}

document.querySelectorAll('#chartTools .tool').forEach((b) => { b.onclick = () => setTool(b.dataset.tool); });
document.querySelectorAll('#chartTools [data-axis]').forEach((b) => { b.onclick = () => setZoomAxis(b.dataset.axis); });
$('tbUndo').onclick = undoView;
$('tbFit').onclick = home;
$('tbYAuto').onclick = () => { if (S.yFix) { pushHist(true); S.yFix = null; scheduleBase(); } };

const SPANS = [['15 Minuten', 9e5], ['1 Stunde', 36e5], ['4 Stunden', 144e5], ['8 Stunden', 288e5], ['12 Stunden', 432e5],
  ['1 Tag', D], ['2 Tage', 2 * D], ['1 Woche', 7 * D], ['30 Tage', 30 * D], ['1 Jahr', 365 * D], [T('main.alleDaten'), 0]];
$('spanGrid').innerHTML = SPANS.map(([l, ms]) => `<button type="button" data-ms="${ms}">${l}</button>`).join('');
function showSpan(ms) {
  if (!S.view) return;
  pushHist(true);
  if (!ms) { home(); return; }
  const end = Math.min(S.view.t1, S.full.t1);
  Motion.glide(end - ms, end);
}
$('spanGrid').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ms]'); if (!b) return;
  showSpan(+b.dataset.ms);
  closeMenus();
});
const curSpan = () => (S.view ? S.view.t1 - S.view.t0 : 0);

/* calendar quick selection (today, yesterday, this week …) – start of day/week/year as in the export */
const PRESETS = [[T('main.heute'), 'd', 0], [T('main.gestern'), 'd', -1], [T('main.dieseWoche'), 'w', 0], [T('main.letzteWoche'), 'w', -1],
  [T('main.dieserMonat'), 'm', 0], [T('main.letzterMonat'), 'm', -1], [T('main.diesesJahr'), 'y', 0], [T('main.letztesJahr'), 'y', -1]];
$('presetGrid').innerHTML = PRESETS.map(([l], i) => `<button type="button" data-p="${i}">${l}</button>`).join('');
/** Reference time: now (local time) – or the end of the data if the data do not reach today */
function presetRef() {
  const now = Date.now() - new Date().getTimezoneOffset() * 6e4;    // time stamps are local time without zone
  return S.full ? Math.min(now, S.full.t1) : now;
}
function periodOf(kind, off, ref) {
  const ex = S.settings.export || {}, dOff = parseClock(ex.dayStart || '00:00:00');
  const d = new Date(ref - dOff), y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  let a, b;
  if (kind === 'd') { a = Date.UTC(y, m, day + off); b = Date.UTC(y, m, day + off + 1); }
  else if (kind === 'w') {
    const ws = ex.weekStart ?? 1, back = (d.getUTCDay() - ws + 7) % 7;
    a = Date.UTC(y, m, day - back + 7 * off); b = a + 7 * D;
  } else if (kind === 'm') { a = Date.UTC(y, m + off, 1); b = Date.UTC(y, m + off + 1, 1); }
  else {
    const ys = ex.yearStart ?? 0, yy = m >= ys ? y : y - 1;
    a = Date.UTC(yy + off, ys, 1); b = Date.UTC(yy + off + 1, ys, 1);
  }
  return [a + dOff, b + dOff];
}
function updatePresets() {
  if (!S.full) { $('presetInfo').textContent = ''; return; }
  const now = Date.now() - new Date().getTimezoneOffset() * 6e4, ref = presetRef();
  $('presetInfo').textContent = ref < now - D
    ? T('main.bezugEndeDerDaten', { p0: fmtDate(ref) }) : T('main.bezugHeute');
  for (const b of $('presetGrid').querySelectorAll('button')) {
    const [, k, o] = PRESETS[+b.dataset.p], [a, z] = periodOf(k, o, ref);
    b.disabled = z <= S.full.t0 || a >= S.full.t1;                  // no data in this period
    b.classList.toggle('sel', !!S.view && Math.abs(S.view.t0 - a) < 1000 && Math.abs(S.view.t1 - z) < 1000);
  }
}
$('presetGrid').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-p]'); if (!b || !S.view) return;
  const [, k, o] = PRESETS[+b.dataset.p], [a, z] = periodOf(k, o, presetRef());
  pushHist(true);
  Motion.glide(a, z);
  closeMenus();
});
S.listeners.push(updatePresets);
S.listeners.push(Lazy.schedule);           // work-file curves: fetch the visible window
$('tbFirst').onclick = () => { if (S.view) { pushHist(true); Motion.glide(S.full.t0, S.full.t0 + curSpan()); } };
$('tbPrev').onclick = () => { if (S.view) { pushHist(true); Motion.glide(S.view.t0 - curSpan(), S.view.t1 - curSpan()); } };
$('tbNext').onclick = () => { if (S.view) { pushHist(true); Motion.glide(S.view.t0 + curSpan(), S.view.t1 + curSpan()); } };
$('tbLast').onclick = () => { if (S.view) { pushHist(true); Motion.glide(S.full.t1 - curSpan(), S.full.t1); } };
S.listeners.push(() => {
  // the time button only shows the duration; from/to are in the tooltip and in the drop-down
  const sp = curSpan(), m = SPANS.find(([, ms]) => ms && Math.abs(ms - sp) < 1000);
  const all = S.view && S.full && Math.abs(S.view.t0 - S.full.t0) < 1000 && Math.abs(S.view.t1 - S.full.t1) < 1000;
  $('tbSpanLbl').textContent = !S.view ? '–' : m && !all ? m[0] : fmtDur(sp);
  $('tbSpan').dataset.tip = S.view ? T('main.angezeigterZeitraumKlickZeitraum', { p0: fmtDT(S.view.t0), p1: fmtDT(S.view.t1) }) : T('main.angezeigterZeitraumNochKeine');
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

/* Y scaling: automatic / whole range / fixed values */
const YMODE_LBL = { auto: T('main.yAutomatisch'), full: T('main.yGesamtbereich'), fixed: T('main.yFest') };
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
  return S.axisMode === 'common' ? [{ key: '__common', name: T('chart.gemeinsameYAchse'), color: '#111', r: S._commonY }]
    : visCurves().map((c) => ({ key: c.name, name: c.name + (c.unit ? ` [${c.unit}]` : ''), color: c.color, r: c._y }));
}
function openYDlg() {
  if (!S.curves.length) { setStatus(T('calc.bitteZuerstDatenLaden')); return; }
  const yr = S.settings.yRanges || {};
  $('yTable').tBodies[0].innerHTML = yRows().map((x) => {
    const f = yr[x.key] || {};
    return `<tr data-key="${esc(x.key)}"><td class="l"><span class="sw" style="background:${x.color}"></span>${esc(x.name)}</td>`
      + `<td><input class="ymin" value="${f.min != null ? numStr(f.min) : ''}" placeholder="${x.r ? fmtNum(x.r.min) : ''}"></td>`
      + `<td><input class="ymax" value="${f.max != null ? numStr(f.max) : ''}" placeholder="${x.r ? fmtNum(x.r.max) : ''}"></td></tr>`;
  }).join('') || T('main.keineSichtbarenKurven');
  $('yDlg').showModal();
}
$('yFromView').onclick = () => {
  const rows = new Map(yRows().map((x) => [x.key, x.r]));
  for (const tr of $('yTable').tBodies[0].rows) {
    const r = rows.get(tr.dataset.key); if (!r) continue;
    const st = niceStep(r.max - r.min, 50);                      // round to “nice” values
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
  if (bad) setStatus(T('main.eintragEintraegeIgnoriertMinimum', { bad }));
});

const OPT_MAP = { optGaps: 'gaps', optStep: 'step', optPoints: 'points', optRaw: 'raw', optBands: 'bands' };
for (const [id, key] of Object.entries(OPT_MAP)) {
  $(id).onchange = () => { S.opt[key] = $(id).checked; S.settings.opt = { ...S.opt }; saveSettings(); scheduleBase(); };
}

// drop-down menus
function closeMenus(except) { for (const m of document.querySelectorAll('.menu')) if (m !== except) m.hidden = true; }
for (const [btn, menu] of [['tbSpan', 'menuSpan'], ['tbView', 'menuView'], ['tbYScale', 'menuYScale'], ['tbImg', 'menuImg'], ['btnWs', 'menuWs']]) {
  $(btn).onclick = (e) => { e.stopPropagation(); const m = $(menu); closeMenus(m); m.hidden = !m.hidden; };
}
document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) closeMenus(); });

// image
$('imgCopy').onclick = () => {
  closeMenus();
  if (!S.view) return;
  composeImage().toBlob((blob) => {
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
      () => setStatus(T('main.diagrammAlsBildIn')),
      () => setStatus(T('main.kopierenNichtMoeglichBitte')));
  }, 'image/png');
};
$('imgSave').onclick = async () => {
  closeMenus();
  if (!S.view) return;
  const data = composeImage().toDataURL('image/png').split(',')[1];
  const stamp = toInput(S.view.t0).replace(/[-:]/g, '').replace('T', '_').slice(0, 13);
  try {
    const r = await api('/api/save', { filename: T('main.trendPng', { stamp }), content: data, kind: 'png', initialDir: S.settings.exportDir || null });
    if (r.path) setStatus(T('main.bildGespeichert') + r.path);
  } catch (e) {
    const a = document.createElement('a');
    a.href = 'data:image/png;base64,' + data; a.download = T('main.trendPng', { stamp }); a.click();
  }
};

/* ------------------------------------------------------------------ keyboard, splitter, misc. */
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
    case '+': pushHist(); Motion.glide(t0 + span * 0.15, t1 - span * 0.15); break;
    case '-': pushHist(); Motion.glide(t0 - span * 0.2, t1 + span * 0.2); break;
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
    if (a != null && b != null && b > a) { pushHist(true); Motion.glide(a, b); }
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
  Motion.glide(Math.min(S.ana.a, S.ana.b) - span * 0.05, Math.max(S.ana.a, S.ana.b) + span * 0.05);
};
$('btnAnaCopy').onclick = copyStats;

$('btnFiles').onclick = openFiles;
$('btnReport').onclick = openReport;
$('btnHelp').onclick = openHelp;
$('emptyFolder').onclick = chooseFolder;
$('emptyTour').onclick = startTour;

/* ------------------------------------------------------------------ start */
new ResizeObserver(resize).observe($('chartWrap'));
setInterval(() => api('/api/heartbeat', {}).catch(() => {}), 30000);
api('/api/heartbeat', {}).catch(() => {});
window.addEventListener('pagehide', () => navigator.sendBeacon('/api/bye?t=' + encodeURIComponent(ST_TOKEN)));
updateHint();
document.body.classList.add('no-data');

/* No suggestion lists of earlier entries (browser autofill) in the app's input fields: they cover the dialogs and
   are of no use for numbers and names. Set on the fields there are and on every field when it gets the focus
   (fields that are created later). */
function noAutofill(el) {
  if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'FORM') && el.getAttribute('autocomplete') !== 'off') {
    el.setAttribute('autocomplete', 'off');
    if (el.tagName !== 'FORM') el.setAttribute('spellcheck', 'false');
  }
}
document.querySelectorAll('form, input, textarea').forEach(noAutofill);
document.addEventListener('focusin', (e) => noAutofill(e.target), true);

(async () => {
  try { S.settings = Object.assign(S.settings, await api('/api/settings')); } catch (e) { /* defaults */ }
  api('/api/info').then((i) => { $('version').textContent = `${i.name} ${i.version}`; if (i.system) SYS = i.system; applyPoolSize(); }).catch(() => {});
  S.settings.colors = S.settings.colors || {};
  S.settings.curveCfg = S.settings.curveCfg || {};
  S.axisMode = S.settings.axisMode || 'individual';
  Object.assign(S.opt, S.settings.opt || {});
  for (const [id, key] of Object.entries(OPT_MAP)) $(id).checked = !!S.opt[key];
  $('selAxis').value = S.axisMode;
  setYMode(S.settings.yMode || 'auto');
  // language stored in the settings but not yet in this browser profile (e.g. new profile): switch once
  if (S.settings.language && S.settings.language !== I18N.current && LANG[S.settings.language]) {
    try { localStorage.setItem('st-lang', S.settings.language); location.reload(); return; } catch (e) { /* keep */ }
  }
  setDecimals(S.settings.decimals);
  GPU.detect();
  Motion.setMode(S.settings.motion);
  $('chkRecursive').checked = !!S.settings.recursive;
  if (S.settings.chartH) $('chartWrap').style.height = S.settings.chartH + 'px';
  // Deliberately no folder is opened at start – the last one only serves as the start point of the folder dialog
  S.settings.prevFolder = S.settings.lastFolder || S.settings.prevFolder || null;
  S.settings.lastFolder = null;
  const startFolder = S.settings.openOnStart;      // only via the command line “--folder”
  delete S.settings.openOnStart;
  saveSettings();
  if (startFolder) { $('folderPath').value = startFolder; await openFolder(startFolder); }
  if (!S.settings.onboarded) setTimeout(startTour, 400);
})();


/* ------------------------------------------------------------------ panes: drag & drop */
/** Number of the pane (1 = top) – only if there are several panes */
function paneIndexOf(c) {
  const keys = [...new Set(S.curves.filter((x) => x.visible && x.n).map(paneKey))].sort((a, b) => a - b);
  if (keys.length < 2) return 0;
  const k = paneKey(c), i = keys.indexOf(k);
  return i >= 0 ? i + 1 : 0;
}
function setPane(c, key) {
  S.settings.panes = S.settings.panes || {};
  if (key) S.settings.panes[c.name] = key; else delete S.settings.panes[c.name];
  // keep pane numbers without gaps (0, 1, 2 …) – the order is kept
  const used = [...new Set(S.curves.map(paneKey))].sort((a, b) => a - b);
  for (const [name, k] of Object.entries(S.settings.panes)) {
    const nk = used.indexOf(k);
    if (nk <= 0) delete S.settings.panes[name]; else S.settings.panes[name] = nk;
  }
  if (S.yFix) S.yFix = null;                          // the Y zoom refers to the old layout
  if (!c.visible) setVisible(c, true);
  saveSettings(); renderLegend(); scheduleBase();
}
function setAllPanes(each) {
  S.settings.panes = {};
  if (each) S.curves.filter((c) => c.visible && c.n).forEach((c, i) => { if (i) S.settings.panes[c.name] = i; });
  S.yFix = null;
  saveSettings(); renderLegend(); scheduleBase();
  setStatus(each ? T('main.jedeSichtbareKurveHat') : T('main.alleKurvenInEinem'));
}
$('optPanesOne').onclick = () => { closeMenus(); setAllPanes(false); };
$('optPanesEach').onclick = () => { closeMenus(); setAllPanes(true); };

let dragCurve = null;
$('legendTable').addEventListener('dragstart', (e) => {
  const tr = e.target.closest && e.target.closest('tr[data-id]');
  if (!tr) return;
  dragCurve = S.curves.find((c) => String(c.id) === tr.dataset.id) || null;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragCurve ? dragCurve.name : '');
  document.body.classList.add('dragging-curve');
});
$('legendTable').addEventListener('dragend', () => { dragCurve = null; S.dropHint = null; document.body.classList.remove('dragging-curve'); scheduleOver(); });
/** Target under the mouse pointer: an existing pane or (bottom strip) a new pane */
function dropTarget(y) {
  if (!S.panes || !S.panes.length) return null;
  const last = S.panes[S.panes.length - 1], band = Math.min(40, last.h * 0.3);
  if (y > last.y + last.h - band) return { add: true, y: last.y + last.h - band, h: band };
  const pn = paneAt(y);
  return pn ? { pane: pn, y: pn.y, h: pn.h } : null;
}
cOver.addEventListener('dragover', (e) => {
  if (!dragCurve) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  S.dropHint = dropTarget(e.offsetY);
  scheduleOver();
});
cOver.addEventListener('dragleave', () => { S.dropHint = null; scheduleOver(); });
cOver.addEventListener('drop', (e) => {
  e.preventDefault();
  const c = dragCurve, t = dropTarget(e.offsetY);
  S.dropHint = null; dragCurve = null;
  if (!c || !t) { scheduleOver(); return; }
  const maxKey = Math.max(0, ...S.curves.map(paneKey));
  setPane(c, t.add ? maxKey + 1 : t.pane.key);
  setStatus(t.add ? T('main.inEigenemDiagrammbereich', { name: c.name }) : T('main.inBereich', { name: c.name, p1: t.pane.i + 1 }));
});
