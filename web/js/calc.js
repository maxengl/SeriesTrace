// SPDX-License-Identifier: MIT
/* SeriesTrace – Berechnete Kurven (Formeln aus vorhandenen Kurven) */
'use strict';

const CALC = { editing: -1, timer: 0 };

/** Berechnete Kurven neu erzeugen (am Ende der Kurvenliste) */
function applyCalcCurves() {
  S.curves = S.curves.filter((c) => !c.calc);
  const defs = S.settings.calc || [];
  const hidden = new Set(S.settings.hidden || []);
  const used = new Set(S.curves.map((c) => c.color));
  for (const def of defs) {
    def.error = null;
    try {
      if (S.curves.some((c) => c.name === def.name)) throw new Error('Name ist bereits vergeben');
      const r = Formula.evaluate(def, S.curves);
      const n = r.t.length;
      if (!n) throw new Error('Keine gemeinsamen Werte der verwendeten Kurven');
      let vmin = Infinity, vmax = -Infinity;
      for (let i = 0; i < n; i++) { const x = r.v[i]; if (x < vmin) vmin = x; if (x > vmax) vmax = x; }
      const base = S.curves.find((c) => c.name === r.refs[0]);
      let color = S.settings.colors[def.name];
      if (!color) { color = PALETTE.find((p) => !used.has(p)) || '#111111'; S.settings.colors[def.name] = color; }
      used.add(color);
      const c = {
        id: S.curves.length, name: def.name, unit: def.unit || '', calc: true, formula: def.formula,
        n, t: r.t, v: r.v, tmin: r.t[0], tmax: r.t[n - 1], vmin, vmax, dt: base ? base.dt : null,
        files: [`berechnet: ${def.formula}`], conflicts: 0, color, visible: !hidden.has(def.name),
        vf: null, hlRes: null, cfg: mergeCfg(S.settings.curveCfg[def.name]),
      };
      recomputeCurve(c);
      S.curves.push(c);
    } catch (e) { def.error = e.message; }
  }
}

async function refreshAfterCalc() {
  const work = S.curves.filter((c) => !c.calc).reduce((m, c) => Math.max(m, c.n || 0), 0);
  await Spin.run('Formel wird berechnet …', () => { applyCalcCurves(); recomputeHighlights(); }, (S.settings.calc || []).length ? work : 0);
  renderLegend();
  scheduleBase();
  scheduleStats();
  if (DT.open) { fillDetailSelect(); updateDetailSoon(); }
}

/* ------------------------------------------------------------------ Dialog */
function openCalc() {
  if (!S.curves.length) { setStatus('Bitte zuerst Daten laden.'); return; }
  CALC.editing = -1;
  clearCalcForm();
  renderCalcList();
  $('cfInsert').innerHTML = '<option value="">Kurve einfügen …</option>' + S.curves.filter((c) => !c.calc || true)
    .map((c) => `<option>${esc(c.name)}</option>`).join('');
  $('calcDlg').showModal();
  $('cfName').focus();
}
function renderCalcList() {
  const defs = S.settings.calc || [];
  $('calcList').innerHTML = defs.length
    ? '<thead><tr><th class="l">Name</th><th class="l">Formel</th><th class="l">Status</th><th></th></tr></thead><tbody>'
      + defs.map((d, i) => `<tr data-i="${i}"><td class="l"><b>${esc(d.name)}</b>${d.unit ? ` <span class="muted">[${esc(d.unit)}]</span>` : ''}</td>
        <td class="l mono">${esc(d.formula)}</td><td class="l ${d.error ? 'warn' : 'ok'}">${d.error ? esc(d.error) : '✓ berechnet'}</td>
        <td><button type="button" class="ic flat" data-act="edit" data-tip="Bearbeiten"><svg><use href="#i-gear"/></svg></button>
        <button type="button" class="ic flat" data-act="del" data-tip="Löschen"><svg><use href="#i-close"/></svg></button></td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="muted l">Noch keine berechneten Kurven. Unten eine Formel eingeben – z. B. eine Leistung <span class="mono">[Spannung] * [Strom] / 1000</span>, eine Differenz <span class="mono">[Vorlauf] - [Rücklauf]</span> oder eine Summe mehrerer Antriebe.</td></tr></tbody>';
}
function clearCalcForm() {
  $('cfName').value = ''; $('cfUnit').value = ''; $('cfFormula').value = '';
  $('cfCheck').textContent = ''; $('cfCheck').className = 'small';
  $('cfSave').textContent = 'Kurve anlegen';
}
function checkFormula() {
  const f = $('cfFormula').value, out = $('cfCheck');
  if (!f.trim()) { out.textContent = ''; return null; }
  try {
    const r = Formula.evaluate({ formula: f }, S.curves.filter((c) => !(CALC.editing >= 0 && c.calc && c.name === S.settings.calc[CALC.editing].name)));
    out.className = 'small ok';
    out.textContent = `✓ ${r.t.length.toLocaleString('de-DE')} Werte · Zeitbasis: „${r.refs[0]}“` + (r.t.length ? ` · erster Wert ${fmtNum(r.v[0])}` : '');
    return r;
  } catch (e) { out.className = 'small warn'; out.textContent = '✗ ' + e.message; return null; }
}
function insertAtCursor(txt) {
  const ta = $('cfFormula'), s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
  ta.value = ta.value.slice(0, s) + txt + ta.value.slice(e);
  ta.focus(); ta.selectionStart = ta.selectionEnd = s + txt.length;
  checkFormula();
}
$('cfInsert').onchange = () => { if ($('cfInsert').value) insertAtCursor(`[${$('cfInsert').value}]`); $('cfInsert').value = ''; };
$('cfFuncs').addEventListener('click', (e) => { const b = e.target.closest('button[data-f]'); if (b) insertAtCursor(b.dataset.f); });
$('cfFormula').addEventListener('input', () => { clearTimeout(CALC.timer); CALC.timer = setTimeout(checkFormula, 250); });
$('cfNew').onclick = () => { CALC.editing = -1; clearCalcForm(); $('cfName').focus(); };
$('cfSave').onclick = () => {
  const name = $('cfName').value.trim(), unit = $('cfUnit').value.trim(), formula = $('cfFormula').value.trim();
  if (!name) { $('cfCheck').className = 'small warn'; $('cfCheck').textContent = 'Bitte einen Namen eingeben.'; $('cfName').focus(); return; }
  const defs = S.settings.calc = S.settings.calc || [];
  const clash = S.curves.some((c) => c.name === name && !(c.calc && CALC.editing >= 0 && defs[CALC.editing].name === name));
  if (clash) { $('cfCheck').className = 'small warn'; $('cfCheck').textContent = 'Dieser Name ist bereits vergeben.'; return; }
  if (!checkFormula()) return;
  if (CALC.editing >= 0) {
    const old = defs[CALC.editing].name;
    if (old !== name) { S.settings.colors[name] = S.settings.colors[old]; S.settings.curveCfg[name] = S.settings.curveCfg[old]; }
    defs[CALC.editing] = { name, unit, formula };
  } else defs.push({ name, unit, formula });
  saveSettings();
  refreshAfterCalc();
  renderCalcList();
  toast(`Berechnete Kurve „${name}“ ${CALC.editing >= 0 ? 'aktualisiert' : 'angelegt'}`);
  CALC.editing = -1; clearCalcForm();
};
$('calcList').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const i = +b.closest('tr').dataset.i, d = S.settings.calc[i];
  if (b.dataset.act === 'del') {
    S.settings.calc.splice(i, 1); saveSettings(); refreshAfterCalc(); renderCalcList();
    toast(`„${d.name}“ gelöscht`);
  } else {
    CALC.editing = i;
    $('cfName').value = d.name; $('cfUnit').value = d.unit || ''; $('cfFormula').value = d.formula;
    $('cfSave').textContent = 'Änderung speichern';
    checkFormula();
  }
});
