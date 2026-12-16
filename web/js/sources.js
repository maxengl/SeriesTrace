// SPDX-License-Identifier: MIT
/* SeriesTrace – files & import: file selection, file filter, import settings with preview */
'use strict';

const SRC = { file: null, timer: 0, marked: new Set(), anchor: null };
const IMPORT_DEFAULT = { encoding: 'auto', delimiter: 'auto', decimal: 'auto', timeformat: 'auto', timecols: 'auto', skip: 0, names: 'auto' };

function folderCfg(folder = S.settings.lastFolder) {
  S.settings.folders = S.settings.folders || {};
  const f = S.settings.folders[folder] || {};
  return { options: { ...IMPORT_DEFAULT, ...(f.options || {}) }, exclude: f.exclude || [], pattern: f.pattern || '' };
}
function isDefaultImport(o) { return Object.keys(IMPORT_DEFAULT).every((k) => String(o[k]) === String(IMPORT_DEFAULT[k])); }

function openFiles() {
  if (!S.settings.lastFolder) { setStatus(T('sources.bitteZuerstEinenOrdner')); return; }
  const fc = folderCfg();
  $('srcPattern').value = fc.pattern;
  $('impDelim').value = fc.options.delimiter; $('impDec').value = fc.options.decimal;
  $('impTime').value = fc.options.timeformat; $('impTcols').value = fc.options.timecols; $('impSkip').value = fc.options.skip;
  $('impNames').value = fc.options.names || 'auto';
  $('impEnc').value = fc.options.encoding || 'auto';
  SRC.marked = new Set(); SRC.anchor = null;
  renderFileList();
  const first = S.files.find((f) => !f.excluded) || S.files[0];
  SRC.file = first ? first.name : null;
  $('filesDlg').showModal();
  updatePreview();
}

function renderFileList() {
  const excl = new Set(folderCfg().exclude);
  const nOk = S.files.filter((f) => !f.excluded && !f.error).length, nErr = S.files.filter((f) => f.error).length;
  const conf = S.curves.filter((c) => c.conflicts);
  $('srcSummary').innerHTML = T('sources.dateiEnImOrdner', { p0: S.files.length, nOk })
    + (S.files.length - nOk - nErr ? T('sources.ausgeschlossen', { p0: S.files.length - nOk - nErr }) : '') + (nErr ? T('sources.mitFehler', { nErr }) : '')
    + (conf.length ? T('sources.widerspruechlicheWerteGleicherZeitstempe', { p0: conf.map((c) => `${esc(c.name)} (${c.conflicts.toLocaleString(LOCALE)}×)`).join(', ') }) : '');
  $('srcTable').innerHTML = T('sources.dateiZeilenKurvenUebersprungen')
    + S.files.map((f) => `<tr data-name="${esc(f.name)}" class="${f.name === SRC.file ? 'sel' : ''}${f.excluded ? ' off' : ''}">
      <td class="l"><input type="checkbox" ${excl.has(f.name) ? '' : 'checked'}></td><td class="l">${esc(f.name)}</td>
      <td>${f.excluded ? '–' : f.rows.toLocaleString(LOCALE)}</td><td>${f.excluded ? '–' : f.curves}</td><td>${f.excluded ? '–' : f.skipped}</td><td class="l muted">${esc(f.encoding || '–')}</td>
      <td class="l ${f.error ? 'warn' : 'muted'}">${esc(f.error || f.format)}</td></tr>`).join('') + '</tbody>';
  SRC.marked = new Set([...SRC.marked].filter((n) => S.files.some((f) => f.name === n)));
  showMarks();
}

/* ---------------------------------------------------------------- selecting many files at once */
const srcRows = () => [...$('srcTable').querySelectorAll('tbody tr')];
/** Header box: checked when all files are checked, "partly" when some are */
function updateAllBox() {
  const box = $('srcAll'); if (!box) return;
  const boxes = srcRows().map((tr) => tr.querySelector('input'));
  const on = boxes.filter((b) => b.checked).length;
  box.checked = on > 0 && on === boxes.length;
  box.indeterminate = on > 0 && on < boxes.length;
}
/** Marked rows (several at once, like in Windows Explorer) and the buttons that act on them */
function showMarks() {
  for (const tr of srcRows()) tr.classList.toggle('mark', SRC.marked.has(tr.dataset.name));
  const n = SRC.marked.size;
  $('srcMarkOn').disabled = $('srcMarkOff').disabled = !n;
  $('srcMarked').textContent = n > 1 ? T('sources.marked', { n }) : '';
  updateAllBox();
}
function setChecks(rows, on) {
  for (const tr of rows) tr.querySelector('input').checked = on;
  updateAllBox();
}
$('srcMarkOn').onclick = () => setChecks(srcRows().filter((tr) => SRC.marked.has(tr.dataset.name)), true);
$('srcMarkOff').onclick = () => setChecks(srcRows().filter((tr) => SRC.marked.has(tr.dataset.name)), false);
$('srcWrap').addEventListener('keydown', (e) => {   // space: switch the checks of the marked rows
  if (e.key !== ' ' || e.target.matches('input') || !SRC.marked.size) return;
  e.preventDefault();
  const rows = srcRows().filter((tr) => SRC.marked.has(tr.dataset.name));
  setChecks(rows, !rows.every((tr) => tr.querySelector('input').checked));
});

function importOptsFromUI() {
  return { delimiter: $('impDelim').value, decimal: $('impDec').value, timeformat: $('impTime').value,
    timecols: $('impTcols').value, skip: Math.max(0, parseInt($('impSkip').value, 10) || 0), names: $('impNames').value, encoding: $('impEnc').value };
}

async function updatePreview() {
  if (!SRC.file) { $('impRaw').textContent = ''; $('impResult').textContent = T('sources.keineDateiAusgewaehlt'); return; }
  $('impFile').textContent = SRC.file;
  try {
    const r = await api('/api/preview', { folder: S.settings.lastFolder, file: SRC.file, options: importOptsFromUI() });
    $('impRaw').textContent = r.raw.map((l, i) => `${String(i + 1).padStart(2)} │ ${l}`).join('\n');
    if (r.error) { $('impResult').innerHTML = `<span class="warn">✗ ${esc(r.error)}</span>`; return; }
    $('impResult').innerHTML = T('sources.zeilenKurveN', { p0: esc(r.encoding), p1: esc(r.format), p2: r.partial ? T('sources.vorschauDerErsten') : '', p3: r.rows.toLocaleString(LOCALE), curves: r.curves, p5: r.skipped ? T('sources.zeileNUebersprungen', { skipped: r.skipped }) : '' })
      + T('sources.kurveErsterZeitstempelErster')
      + r.sample.map((s) => `<tr><td class="l">${esc(s.name)}${s.unit ? ` <span class="muted">[${esc(s.unit)}]</span>` : ''}</td><td class="l">${s.t.length ? fmtDT(s.t[0]) : '–'}</td><td>${s.v.length ? fmtNum(s.v[0]) : '–'}</td></tr>`).join('')
      + '</tbody></table>' + (r.curves > r.sample.length ? T('sources.undWeitere', { p0: r.curves - r.sample.length }) : '');
  } catch (e) { $('impResult').innerHTML = `<span class="warn">${esc(e.message)}</span>`; }
}

async function applySources() {
  const folder = S.settings.lastFolder;
  const exclude = [...$('srcTable').querySelectorAll('tbody tr')].filter((tr) => !tr.querySelector('input').checked).map((tr) => tr.dataset.name);
  S.settings.folders[folder] = { options: importOptsFromUI(), exclude, pattern: $('srcPattern').value.trim() };
  saveSettings();
  await openFolder(folder);
  renderFileList();
  updatePreview();
  toast(T('sources.dateienNeuEingelesen'));
}

$('srcTable').addEventListener('change', (e) => {
  if (e.target.id === 'srcAll') { setChecks(srcRows(), e.target.checked); return; }
  updateAllBox();
});
$('srcTable').addEventListener('click', (e) => {
  const tr = e.target.closest('tbody tr'); if (!tr) return;
  if (e.target.matches('input')) return;
  // marking: click = this row only, Ctrl+click = add/remove, Shift+click = range from the last clicked row
  const name = tr.dataset.name, rows = srcRows();
  if (e.shiftKey && SRC.anchor) {
    const i = rows.findIndex((r) => r.dataset.name === SRC.anchor), j = rows.indexOf(tr);
    if (!e.ctrlKey) SRC.marked.clear();
    for (let k = Math.min(i, j); k <= Math.max(i, j); k++) SRC.marked.add(rows[k].dataset.name);
    document.getSelection().removeAllRanges();
  } else if (e.ctrlKey || e.metaKey) {
    if (SRC.marked.has(name)) SRC.marked.delete(name); else SRC.marked.add(name);
    SRC.anchor = name;
  } else { SRC.marked = new Set([name]); SRC.anchor = name; }
  showMarks();
  SRC.file = tr.dataset.name;
  for (const r of $('srcTable').querySelectorAll('tr.sel')) r.classList.remove('sel');
  tr.classList.add('sel');
  updatePreview();
});
$('filesDlg').addEventListener('change', (e) => { if (e.target.closest('#impBox')) updatePreview(); });
$('impSkip').addEventListener('input', () => { clearTimeout(SRC.timer); SRC.timer = setTimeout(updatePreview, 300); });
$('impReset').onclick = () => {
  $('impDelim').value = 'auto'; $('impDec').value = 'auto'; $('impTime').value = 'auto'; $('impTcols').value = 'auto'; $('impSkip').value = 0; $('impNames').value = 'auto'; $('impEnc').value = 'auto';
  updatePreview();
};
$('srcApply').onclick = applySources;
