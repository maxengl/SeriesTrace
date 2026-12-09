// SPDX-License-Identifier: MIT
/* SeriesTrace – Bedienhilfe: Tooltips, Hinweismeldungen, Einführung, Tastenkürzel
 *
 * Tooltips: data-tip="Titel|Erklärung|Taste" (Erklärung und Taste optional).
 * Ein normales title-Attribut wird automatisch übernommen.
 */
'use strict';

const Tips = (() => {
  const box = document.createElement('div');
  box.id = 'tipBox';
  box.hidden = true;
  document.body.appendChild(box);
  let timer = 0, cur = null;

  function content(el) {
    if (el.hasAttribute('title')) {           // natives Tooltip ersetzen
      const t = el.getAttribute('title');
      el.removeAttribute('title');
      if (t && !el.dataset.tip) el.dataset.tip = t.includes('|') ? t : t.replace(/\n/g, ' · ');
    }
    return el.dataset.tip;
  }
  function show(el) {
    const tip = content(el);
    if (!tip) return;
    const [title, text, key] = tip.split('|');
    box.innerHTML = `<div class="tip-t">${esc(title)}${key ? `<kbd>${esc(key)}</kbd>` : ''}</div>${text ? `<div class="tip-d">${esc(text)}</div>` : ''}`;
    box.hidden = false;
    const r = el.getBoundingClientRect(), bw = box.offsetWidth, bh = box.offsetHeight;
    let x = r.left + r.width / 2 - bw / 2, y = r.bottom + 8;
    if (y + bh > innerHeight - 6) y = r.top - bh - 8;
    box.style.left = clamp(x, 6, innerWidth - bw - 6) + 'px';
    box.style.top = Math.max(6, y) + 'px';
  }
  function hide() { clearTimeout(timer); box.hidden = true; cur = null; }

  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('[data-tip],[title]');
    if (el === cur) return;
    hide();
    if (!el || el.closest('#tipBox') || e.target.closest('canvas')) return;
    cur = el;
    content(el);
    timer = setTimeout(() => show(el), 450);
  });
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('keydown', hide, true);
  window.addEventListener('scroll', hide, true);
  return { hide };
})();

/** Kurze Hinweismeldung unten rechts */
function toast(msg, sub) {
  const wrap = $('toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<div>${esc(msg)}</div>${sub ? `<div class="muted small">${esc(sub)}</div>` : ''}`;
  wrap.appendChild(el);
  setStatus(msg + (sub ? ' · ' + sub : ''));
  setTimeout(() => el.classList.add('out'), 3800);
  setTimeout(() => el.remove(), 4300);
}

/* ------------------------------------------------------------------ Einführung */
const TOUR = [
  { title: 'Willkommen bei SeriesTrace', text: 'SeriesTrace zeigt Zeitreihen aus CSV-Dateien als Kurven an, wertet sie aus und exportiert Ergebnisse als CSV oder PDF-Bericht. Alles bleibt lokal auf diesem Rechner.', target: null },
  { title: '1 · Ordner wählen', text: 'Wählen Sie den Ordner mit Ihren CSV-Dateien. Kurven mit gleichem Namen werden über alle Dateien zusammengeführt. Mit „Aktualisieren“ werden neue oder geänderte Dateien eingelesen.', target: '#btnFolder' },
  { title: '2 · Navigieren', text: 'Rahmen aufziehen zum Zoomen, mit X/Y die Zoomrichtung begrenzen. Mausrad zoomt, Doppelklick zeigt wieder alle Daten. Die Uhr zeigt die Anzeigedauer – per Klick Zeitraum eingeben oder Dauer wählen. Die Übersichtsleiste unter dem Diagramm zeigt den gesamten Zeitraum – dort lässt sich der Ausschnitt verschieben.', target: '#chartTools .tgroup' },
  { title: '3 · Analysieren', text: 'Maus über das Diagramm: Lineal mit allen Werten. Dazu Bereichsanalyse mit zwei Linealen, Ereignisse (z. B. Grenzwertverletzungen), Filter gegen Rauschen, berechnete Kurven und die Analyse einer Kurve.', target: '#grpAnalyse' },
  { title: '4 · Legende', text: 'Unter dem Diagramm: Kurven ein-/ausblenden, Farbe ändern, über die beiden Symbole Filter bzw. Ereignisse einstellen. Klick auf einen Namen zeigt dessen Y-Achse.', target: '.legend' },
  { title: '5 · Ergebnisse', text: 'Export als CSV – z. B. Tageswerte mit frei wählbarem Tagesbeginn – oder ein PDF-Bericht mit Diagramm und Kennzahlen. Tipp: Fast jedes Element erklärt sich, wenn Sie kurz mit der Maus darauf zeigen.', target: '#btnExport' },
];
let tourStep = 0;
function startTour() { tourStep = 0; $('tour').hidden = false; renderTour(); }
function endTour() {
  $('tour').hidden = true;
  document.querySelectorAll('.tour-hl').forEach((x) => x.classList.remove('tour-hl'));
  if (!S.settings.onboarded) { S.settings.onboarded = true; saveSettings(); }
}
function renderTour() {
  const st = TOUR[tourStep];
  document.querySelectorAll('.tour-hl').forEach((x) => x.classList.remove('tour-hl'));
  const card = $('tourCard');
  card.querySelector('h3').textContent = st.title;
  card.querySelector('p').textContent = st.text;
  $('tourDots').innerHTML = TOUR.map((_, i) => `<span class="${i === tourStep ? 'on' : ''}"></span>`).join('');
  $('tourPrev').disabled = tourStep === 0;
  $('tourNext').textContent = tourStep === TOUR.length - 1 ? 'Los geht’s' : 'Weiter';
  const tgt = st.target && document.querySelector(st.target);
  if (tgt) {
    tgt.classList.add('tour-hl');
    const r = tgt.getBoundingClientRect(), cw = card.offsetWidth, ch = card.offsetHeight;
    let y = r.bottom + 14;
    if (y + ch > innerHeight - 10) y = Math.max(10, r.top - ch - 14);
    card.style.left = clamp(r.left, 10, innerWidth - cw - 10) + 'px';
    card.style.top = y + 'px';
    card.style.transform = 'none';
  } else {
    card.style.left = '50%'; card.style.top = '40%'; card.style.transform = 'translate(-50%,-50%)';
  }
}
$('tourNext').onclick = () => { if (tourStep >= TOUR.length - 1) endTour(); else { tourStep++; renderTour(); } };
$('tourPrev').onclick = () => { if (tourStep > 0) { tourStep--; renderTour(); } };
$('tourSkip').onclick = endTour;

/* ------------------------------------------------------------------ Hilfe */
const KEYS = [
  ['Rahmen ziehen', 'Zoomen (Richtung je nach XY / X / Y)'], ['Shift + Ziehen, mittlere Maustaste', 'Verschieben'],
  ['Mausrad', 'Zoomen'], ['Strg + Mausrad', 'Nur Werte (Y) zoomen'], ['Shift + Mausrad', 'Zeitlich verschieben'],
  ['Doppelklick', 'Alle Daten anzeigen'], ['Übersichtsleiste', 'Ausschnitt ziehen, Ränder ziehen, daneben klicken'], ['Strg + Z, Rücktaste', 'Vorherige Ansicht'],
  ['← / →', 'Verschieben'], ['+ / −', 'Zoomen'], ['Z / H', 'Werkzeug Zoom / Verschieben'], ['X / Y', 'Zoom nur in X / nur in Y'],
  ['A', 'Bereichsanalyse ein/aus'], ['D', 'Analyse ein/aus'], ['Esc', 'Markierung entfernen, Menüs schließen, Laden abbrechen'], ['F1 oder ?', 'Diese Hilfe'],
];
function openHelp() {
  $('helpKeys').innerHTML = KEYS.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join('');
  $('helpDlg').showModal();
}
$('helpTour').onclick = () => { $('helpDlg').close(); startTour(); };
