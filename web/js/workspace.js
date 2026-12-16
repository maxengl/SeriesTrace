// SPDX-License-Identifier: MIT
/* SeriesTrace – work states ("Arbeitsstände").
 *
 * A work state is a small JSON file (*.seriestrace) with everything needed to restore a session: data source,
 * view, curves with colours/panes/filters/event rules, calculated curves, export settings and live mode.
 * Work states are kept in the program's own folder (%APPDATA%\SeriesTrace\workspaces) and listed in the open
 * dialog with a preview; "From file …" / "Save as …" handle files anywhere else.
 * Format 2 adds a curve list (for the preview), panes and live settings; format 1 files still open.
 */
'use strict';

const WS = { mode: 'open', items: [], current: null };   // current = { data, path, folderExists }

/** Everything needed to restore the current session */
function workspaceData() {
  return {
    app: 'SeriesTrace', format: 2, saved: new Date().toISOString(),
    folder: S.settings.lastFolder, recursive: !!S.settings.recursive, folderCfg: folderCfg(),
    view: S.view, ana: S.ana.on ? { a: S.ana.a, b: S.ana.b } : null, pinT: S.pinT, yFix: S.yFix,
    axisMode: S.axisMode, yMode: S.yMode, yRanges: S.settings.yRanges || {}, opt: S.opt,
    active: (S.curves.find((c) => c.id === S.activeId) || {}).name || null,
    hidden: S.settings.hidden, colors: S.settings.colors, curveCfg: S.settings.curveCfg, panes: S.settings.panes || {},
    calc: (S.settings.calc || []).map(({ name, unit, formula }) => ({ name, unit, formula })),
    export: S.settings.export,
    live: S.settings.live || null,
    curves: S.curves.filter((c) => !c.calc).map((c) => ({ name: c.name, unit: c.unit || '', color: c.color, visible: !!c.visible,
      pane: paneKey(c), filter: !!c.vf || filterActive(c), events: hasHl(c) })),
  };
}
const filterActive = (c) => !!(c.cfg && ((c.cfg.filter.outlier && c.cfg.filter.outlier.on) || (c.cfg.filter.smooth && c.cfg.filter.smooth.type !== 'none')));

/** Restore a work state (opens its data source) */
async function applyWorkspace(w, path) {
  if (!w || w.app !== 'SeriesTrace') throw new Error(T('ws.notSeries'));
  Object.assign(S.settings, { hidden: w.hidden || [], colors: { ...S.settings.colors, ...w.colors }, curveCfg: { ...S.settings.curveCfg, ...w.curveCfg },
    calc: w.calc || [], recursive: w.recursive, axisMode: w.axisMode || 'individual', opt: w.opt || S.opt, panes: w.panes || {} });
  if (w.export) S.settings.export = w.export;
  if (w.live !== undefined) S.settings.live = w.live;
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
  if (typeof Live !== 'undefined') Live.restore();
  renderLegend(); scheduleBase();
  toast(T('ws.opened.toast'), path || '');
}

/* ------------------------------------------------------------------ dialog */
async function openWsDialog(mode) {
  closeMenus();
  if (mode === 'save' && !S.settings.lastFolder) { setStatus(T('ws.noFolder')); return; }
  WS.mode = mode; WS.current = null;
  $('wsTitle').textContent = T(mode === 'open' ? 'ws.titleOpen' : 'ws.titleSave');
  $('wsOpenPane').hidden = mode !== 'open';
  $('wsSavePane').hidden = mode !== 'save';
  $('wsSaveAs').hidden = mode !== 'save';
  $('wsDelete').hidden = mode !== 'open';
  $('wsGo').textContent = T(mode === 'open' ? 'common.open' : 'common.save');
  try { WS.items = (await api('/api/ws/list')).items || []; } catch (e) { WS.items = []; }
  if (mode === 'open') {
    $('wsSel').innerHTML = WS.items.length
      ? WS.items.map((it) => `<option value="${esc(it.name)}">${esc(it.name)} · ${fmtDT(localMs(it.modified), false)}</option>`).join('')
      : `<option value="">${esc(T('ws.none'))}</option>`;
    $('wsSel').disabled = !WS.items.length;
    await loadWsPreview();
  } else {
    $('wsNames').innerHTML = WS.items.map((it) => `<option value="${esc(it.name)}">`).join('');
    $('wsName').value = (S.settings.lastWorkspace || S.settings.lastFolder.split(/[\\/]/).pop() || '').slice(0, 80);
    $('wsSaveInfo').textContent = T('ws.saveInfo');
  }
  updateWsButtons();
  $('wsDlg').showModal();
  if (mode === 'save') $('wsName').select();
}
/** Timestamps from the server are real UTC times; the program shows local wall-clock times */
const localMs = (ms) => ms - new Date(ms).getTimezoneOffset() * 6e4;

function updateWsButtons() {
  $('wsGo').disabled = WS.mode === 'open' ? !WS.current : !$('wsName').value.trim();
  $('wsDelete').disabled = !(WS.current && WS.current.name);
}

async function loadWsPreview() {
  const name = $('wsSel').value;
  WS.current = null;
  if (!name) { $('wsPreview').innerHTML = ''; updateWsButtons(); return; }
  try {
    const r = await api('/api/ws/read', { name });
    WS.current = { data: JSON.parse(r.content), path: r.path, folderExists: r.folderExists, name };
  } catch (e) { $('wsPreview').textContent = T('ws.openFailed', { msg: e.message }); updateWsButtons(); return; }
  renderWsPreview();
}

/** Summary of a work state before it is opened */
function renderWsPreview() {
  const cur = WS.current, w = cur && cur.data;
  if (!w) { $('wsPreview').innerHTML = ''; updateWsButtons(); return; }
  const row = (k, v) => `<tr><th>${esc(T(k))}</th><td>${v}</td></tr>`;
  const rows = [];
  rows.push(row('ws.pv.source', `${esc(w.folder || '–')}${w.recursive ? ` <span class="muted">(${esc(T('ws.pv.sub'))})</span>` : ''}`
    + (cur.folderExists ? '' : ` <span class="warn-txt">⚠ ${esc(T('ws.pv.missing'))}</span>`)));
  if (w.saved) rows.push(row('ws.pv.saved', esc(fmtDT(localMs(Date.parse(w.saved)), false))));
  if (w.view) rows.push(row('ws.pv.view', `${esc(fmtDT(w.view.t0, false))} – ${esc(fmtDT(w.view.t1, false))} (${esc(fmtDur(w.view.t1 - w.view.t0))})`));
  if (w.ana) rows.push(row('ws.pv.ana', `${esc(fmtDT(Math.min(w.ana.a, w.ana.b), false))} – ${esc(fmtDT(Math.max(w.ana.a, w.ana.b), false))}`));
  if (w.live && w.live.on) rows.push(row('ws.pv.live', esc(T('ws.pv.liveOn'))));
  if (Array.isArray(w.curves)) {
    const panes = new Set(w.curves.map((c) => c.pane || 0)).size;
    const list = w.curves.map((c) => `<li class="${c.visible ? '' : 'off'}"><i class="sw" style="background:${esc(c.color || '#888')}"></i>${esc(c.name)}`
      + `${c.unit ? ` <span class="muted">[${esc(c.unit)}]</span>` : ''}`
      + `${panes > 1 ? ` <span class="badge pane">${esc(T('ws.pv.pane', { n: (c.pane || 0) + 1 }))}</span>` : ''}`
      + `${c.filter ? ` <span class="badge">${esc(T('ws.pv.filters'))}</span>` : ''}${c.events ? ` <span class="badge">${esc(T('ws.pv.events'))}</span>` : ''}`
      + `${c.visible ? '' : ` <span class="muted">(${esc(T('ws.pv.hidden'))})</span>`}</li>`).join('');
    rows.push(row('ws.pv.curves', `<ul class="ws-curves">${list || esc(T('ws.pv.none'))}</ul>`));
  } else rows.push(row('ws.pv.curves', `<span class="muted">${esc(T('ws.pv.oldFormat'))}</span>`));
  if (w.calc && w.calc.length) rows.push(row('ws.pv.calc', w.calc.map((c) => esc(c.name)).join(', ')));
  $('wsPreview').innerHTML = `<table class="kv">${rows.join('')}</table>`;
  updateWsButtons();
}

$('wsSel').onchange = loadWsPreview;
$('wsName').addEventListener('input', updateWsButtons);
$('wsFromFile').onclick = async () => {
  try {
    const r = await api('/api/open_file', { kind: 'seriestrace', initialDir: S.settings.wsDir || null });
    if (!r.path) return;
    S.settings.wsDir = r.path.replace(/[\\/][^\\/]*$/, '');
    WS.current = { data: JSON.parse(r.content), path: r.path, folderExists: r.folderExists, name: null };
    if (WS.current.data.app !== 'SeriesTrace') throw new Error(T('ws.notSeries'));
    renderWsPreview();
  } catch (e) { $('wsPreview').textContent = T('ws.openFailed', { msg: e.message }); WS.current = null; updateWsButtons(); }
};
$('wsDelete').onclick = async () => {
  const name = WS.current && WS.current.name;
  if (!name || !confirm(T('ws.deleteAsk', { name }))) return;
  try { await api('/api/ws/delete', { name }); toast(T('ws.deleted', { name })); } catch (e) { setStatus(e.message); }
  await openWsDialog('open');
};
$('wsSaveAs').onclick = async () => {
  const base = ($('wsName').value.trim() || T('ws.defaultName')).replace(/[\\/:*?"<>|]+/g, '');
  try {
    const r = await api('/api/save', { filename: `${base}.seriestrace`, content: JSON.stringify(workspaceData(), null, 1), kind: 'seriestrace', initialDir: S.settings.wsDir || null });
    if (!r.path) return;
    S.settings.wsDir = r.path.replace(/[\\/][^\\/]*$/, ''); saveSettings();
    toast(T('ws.saved.toast'), r.path);
    $('wsDlg').close();
  } catch (e) { setStatus(T('ws.saveFailed', { msg: e.message })); }
};
$('wsGo').onclick = async () => {
  if (WS.mode === 'open') {
    const cur = WS.current;
    if (!cur) return;
    $('wsDlg').close();
    try { await applyWorkspace(cur.data, cur.path); if (cur.name) { S.settings.lastWorkspace = cur.name; saveSettings(); } } catch (e) { setStatus(T('ws.openFailed', { msg: e.message })); }
    return;
  }
  const name = $('wsName').value.trim();
  if (!name || /[\\/:*?"<>|]/.test(name) || name.startsWith('.')) { $('wsSaveInfo').textContent = T('ws.badName'); return; }
  const content = JSON.stringify(workspaceData(), null, 1);
  try {
    let r = await api('/api/ws/save', { name, content });
    if (r.exists) {
      if (!confirm(T('ws.overwrite', { name }))) return;
      r = await api('/api/ws/save', { name, content, overwrite: true });
    }
    S.settings.lastWorkspace = name; saveSettings();
    toast(T('ws.saved.toast'), r.path);
    $('wsDlg').close();
  } catch (e) { $('wsSaveInfo').textContent = T('ws.saveFailed', { msg: e.message }); }
};
$('wsOpen').onclick = () => openWsDialog('open');
$('wsSave').onclick = () => openWsDialog('save');
