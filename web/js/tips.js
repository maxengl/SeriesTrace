// SPDX-License-Identifier: MIT
/* SeriesTrace – user help: tooltips, notifications, introduction, keyboard shortcuts
 *
 * Tooltips: data-tip="title|explanation|key" (explanation and key optional).
 * A plain title attribute is taken over automatically.
 */
'use strict';

const Tips = (() => {
  const box = document.createElement('div');
  box.id = 'tipBox';
  box.hidden = true;
  document.body.appendChild(box);
  let timer = 0, cur = null, mx = 0, my = 0;
  document.addEventListener('mousemove', (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });

  function content(el) {
    if (el.hasAttribute('title')) {           // replace the native tooltip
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
    let r = el.getBoundingClientRect();
    if (el.dataset.tipPos === 'cursor') r = { left: mx + 14, width: 0, top: my - 10, bottom: my + 10 };  // large areas: at the mouse pointer
    const bw = box.offsetWidth, bh = box.offsetHeight;
    let x = el.dataset.tipPos === 'cursor' ? r.left : r.left + r.width / 2 - bw / 2, y = r.bottom + 8;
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

/** Short notification at the bottom right */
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

/* ------------------------------------------------------------------ introduction */
const TOUR = [
  { title: T('tips.willkommenBeiSeriestrace'), text: T('tips.seriestraceZeigtZeitreihenAus'), target: null },
  { title: '1 · Ordner wählen', text: T('tips.waehlenSieDenOrdner'), target: '#btnFolder' },
  { title: '2 · Navigieren', text: T('tips.rahmenAufziehenZumZoomen'), target: '#chartTools .tgroup' },
  { title: '3 · Analysieren', text: T('tips.mausUeberDasDiagramm'), target: '#grpAnalyse' },
  { title: '4 · Legende', text: T('tips.unterDemDiagrammKurven'), target: '.legend' },
  { title: '5 · Ergebnisse', text: T('tips.exportAlsCsvZ'), target: '#btnExport' },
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
  $('tourNext').textContent = tourStep === TOUR.length - 1 ? T('tips.losGehtS') : T('tips.weiter');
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

/* ------------------------------------------------------------------ help */
const KEYS = [
  [T('tips.rahmenZiehen'), T('tips.zoomenRichtungJeNach')], [T('tips.shiftZiehenMittlereMaustaste'), T('tips.verschieben')],
  [T('tips.mausrad'), T('tips.zoomen')], [T('tips.strgMausrad'), T('tips.nurWerteYZoomen')], [T('tips.shiftMausrad'), T('tips.zeitlichVerschieben')],
  [T('tips.doppelklick'), T('tips.alleDatenAnzeigen')], [T('tips.uebersichtsleiste'), T('tips.ausschnittZiehenRaenderZiehen')], [T('tips.strgZRuecktaste'), T('tips.vorherigeAnsicht')],
  ['← / →', T('tips.verschieben')], ['+ / −', T('tips.zoomen')], ['Z / H', T('tips.werkzeugZoomVerschieben')], ['X / Y', T('tips.zoomNurInX')],
  ['A', T('tips.bereichsanalyseEinAus')], ['D', T('tips.analyseEinAus')], [T('tips.esc'), T('tips.markierungEntfernenMenuesSchliessen')], [T('tips.f1Oder'), T('tips.dieseHilfe')],
];
function openHelp() {
  $('helpKeys').innerHTML = KEYS.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join('');
  $('helpDlg').showModal();
}
$('helpTour').onclick = () => { $('helpDlg').close(); startTour(); };
