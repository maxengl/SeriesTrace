// SPDX-License-Identifier: MIT
/* SeriesTrace – Dateien & Import: Dateiauswahl, Dateifilter, Importeinstellungen mit Vorschau */
'use strict';

const SRC = { file: null, timer: 0 };
const IMPORT_DEFAULT = { encoding: 'auto', delimiter: 'auto', decimal: 'auto', timeformat: 'auto', timecols: 'auto', skip: 0, names: 'auto' };

function folderCfg(folder = S.settings.lastFolder) {
  S.settings.folders = S.settings.folders || {};
  const f = S.settings.folders[folder] || {};
  return { options: { ...IMPORT_DEFAULT, ...(f.options || {}) }, exclude: f.exclude || [], pattern: f.pattern || '' };
}
function isDefaultImport(o) { return Object.keys(IMPORT_DEFAULT).every((k) => String(o[k]) === String(IMPORT_DEFAULT[k])); }

function openFiles() {
  if (!S.settings.lastFolder) { setStatus('Bitte zuerst einen Ordner wählen.'); return; }
  const fc = folderCfg();
  $('srcPattern').value = fc.pattern;
  $('impDelim').value = fc.options.delimiter; $('impDec').value = fc.options.decimal;
  $('impTime').value = fc.options.timeformat; $('impTcols').value = fc.options.timecols; $('impSkip').value = fc.options.skip;
  $('impNames').value = fc.options.names || 'auto';
  $('impEnc').value = fc.options.encoding || 'auto';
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
  $('srcSummary').innerHTML = `${S.files.length} Datei(en) im Ordner · <b>${nOk}</b> eingelesen`
    + (S.files.length - nOk - nErr ? ` · ${S.files.length - nOk - nErr} ausgeschlossen` : '') + (nErr ? ` · <span class="warn">${nErr} mit Fehler</span>` : '')
    + (conf.length ? `<div class="warn small">Widersprüchliche Werte (gleicher Zeitstempel, anderer Wert) in: ${conf.map((c) => `${esc(c.name)} (${c.conflicts.toLocaleString('de-DE')}×)`).join(', ')} – es gilt jeweils der Wert aus der später sortierten Datei.</div>` : '');
  $('srcTable').innerHTML = '<thead><tr><th class="l" data-tip="Datei einlesen|Haken entfernen, um eine Datei auszuschließen"></th><th class="l">Datei</th><th>Zeilen</th><th>Kurven</th><th>Übersprungen</th><th class="l">Kodierung</th><th class="l">Format / Hinweis</th></tr></thead><tbody>'
    + S.files.map((f) => `<tr data-name="${esc(f.name)}" class="${f.name === SRC.file ? 'sel' : ''}${f.excluded ? ' off' : ''}">
      <td class="l"><input type="checkbox" ${excl.has(f.name) ? '' : 'checked'}></td><td class="l">${esc(f.name)}</td>
      <td>${f.excluded ? '–' : f.rows.toLocaleString('de-DE')}</td><td>${f.excluded ? '–' : f.curves}</td><td>${f.excluded ? '–' : f.skipped}</td><td class="l muted">${esc(f.encoding || '–')}</td>
      <td class="l ${f.error ? 'warn' : 'muted'}">${esc(f.error || f.format)}</td></tr>`).join('') + '</tbody>';
}

function importOptsFromUI() {
  return { delimiter: $('impDelim').value, decimal: $('impDec').value, timeformat: $('impTime').value,
    timecols: $('impTcols').value, skip: Math.max(0, parseInt($('impSkip').value, 10) || 0), names: $('impNames').value, encoding: $('impEnc').value };
}

async function updatePreview() {
  if (!SRC.file) { $('impRaw').textContent = ''; $('impResult').textContent = 'Keine Datei ausgewählt.'; return; }
  $('impFile').textContent = SRC.file;
  try {
    const r = await api('/api/preview', { folder: S.settings.lastFolder, file: SRC.file, options: importOptsFromUI() });
    $('impRaw').textContent = r.raw.map((l, i) => `${String(i + 1).padStart(2)} │ ${l}`).join('\n');
    if (r.error) { $('impResult').innerHTML = `<span class="warn">✗ ${esc(r.error)}</span>`; return; }
    $('impResult').innerHTML = `<div class="ok">✓ ${esc(r.encoding)} · ${esc(r.format)} · ${r.partial ? 'Vorschau der ersten ' : ''}${r.rows.toLocaleString('de-DE')} Zeilen · ${r.curves} Kurve(n)${r.skipped ? ` · ${r.skipped} Zeile(n) übersprungen` : ''}</div>`
      + '<table class="mini"><thead><tr><th class="l">Kurve</th><th class="l">Erster Zeitstempel</th><th>Erster Wert</th></tr></thead><tbody>'
      + r.sample.map((s) => `<tr><td class="l">${esc(s.name)}${s.unit ? ` <span class="muted">[${esc(s.unit)}]</span>` : ''}</td><td class="l">${s.t.length ? fmtDT(s.t[0]) : '–'}</td><td>${s.v.length ? fmtNum(s.v[0]) : '–'}</td></tr>`).join('')
      + '</tbody></table>' + (r.curves > r.sample.length ? `<div class="muted small">… und ${r.curves - r.sample.length} weitere</div>` : '');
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
  toast('Dateien neu eingelesen');
}

$('srcTable').addEventListener('click', (e) => {
  const tr = e.target.closest('tbody tr'); if (!tr) return;
  if (e.target.matches('input')) return;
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
