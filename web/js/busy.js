// SPDX-License-Identifier: MIT
/* SeriesTrace – Ladeanzeige: Fortschrittsring mit Prozentangabe (oder drehender Ring, wenn die Dauer unbekannt ist) */
'use strict';

const Busy = (() => {
  const el = $('busy'), bar = el.querySelector('.bar'), pctEl = el.querySelector('.busy-pct');
  const C = 2 * Math.PI * 27;                       // Kreisumfang (r = 27)
  bar.style.strokeDasharray = C;
  let timer = 0, visible = false, startedAt = 0, onCancel = null;
  const btn = $('busyCancel');
  btn.onclick = () => { if (!onCancel) return; const f = onCancel; onCancel = null; btn.disabled = true; btn.textContent = 'Wird abgebrochen …'; f(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && visible && onCancel) { e.stopPropagation(); btn.click(); } }, true);

  /** cancel: optionale Funktion – dann erscheint die Schaltfläche „Abbrechen“ */
  function show(title, sub = '', determinate = true, delay = 180, cancel = null) {
    clearTimeout(timer);
    onCancel = cancel; btn.hidden = !cancel; btn.disabled = false; btn.textContent = 'Abbrechen';
    el.querySelector('.busy-title').textContent = title;
    el.querySelector('.busy-sub').textContent = sub;
    el.classList.toggle('spin', !determinate);
    set(0);
    startedAt = performance.now();
    if (visible) return;
    timer = setTimeout(() => { el.hidden = false; visible = true; document.body.classList.add('busy'); }, delay);
  }
  function set(p) {
    p = clamp(p, 0, 100);
    bar.style.strokeDashoffset = C * (1 - p / 100);
    pctEl.textContent = Math.floor(p) + ' %';
  }
  function progress(p, sub) {
    el.classList.remove('spin');
    set(p);
    if (sub != null) el.querySelector('.busy-sub').textContent = sub;
  }
  function hide() {
    clearTimeout(timer);
    onCancel = null;
    if (!visible) return;
    progress(100);
    const wait = Math.max(0, 250 - (performance.now() - startedAt));   // kurz 100 % zeigen, kein Flackern
    setTimeout(() => { el.hidden = true; visible = false; document.body.classList.remove('busy'); }, Math.min(wait, 250) + 120);
  }
  return { show, progress, hide };
})();

/* Kleine Ladeanzeige (drehender Kreis) für Rechenarbeiten, die etwas dauern – z. B. Filter, Ereignisse, Analyse.
 * Die Drehung läuft als CSS-Animation auf der Grafikkarte weiter, auch während JavaScript rechnet. */
const Spin = (() => {
  const el = $('spin'), lbl = $('spinLbl');
  let depth = 0;
  const paint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  /** fn ausführen; ab „work“ Werten (Standard: immer) mit Ladeanzeige */
  async function run(label, fn, work = Infinity) {
    if (work < 250000) return fn();                  // kleine Datenmengen: sofort, ohne Anzeige
    depth++;
    lbl.textContent = label;
    el.hidden = false;
    document.body.classList.add('working');
    await paint();                                   // Anzeige erst sichtbar machen, dann rechnen
    try { return await fn(); } finally {
      if (--depth === 0) { el.hidden = true; document.body.classList.remove('working'); }
    }
  }
  return { run };
})();
