// SPDX-License-Identifier: MIT
/* SeriesTrace – loading indicator: progress ring with percentage (or a spinning ring when the duration is unknown) */
'use strict';

const Busy = (() => {
  const el = $('busy'), bar = el.querySelector('.bar'), pctEl = el.querySelector('.busy-pct');
  const C = 2 * Math.PI * 27;                       // circumference (r = 27)
  bar.style.strokeDasharray = C;
  let timer = 0, visible = false, startedAt = 0, onCancel = null;
  const btn = $('busyCancel');
  btn.onclick = () => { if (!onCancel) return; const f = onCancel; onCancel = null; btn.disabled = true; btn.textContent = T('busy.wirdAbgebrochen'); f(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && visible && onCancel) { e.stopPropagation(); btn.click(); } }, true);

  /** cancel: optional function – shows the “Cancel” button */
  function show(title, sub = '', determinate = true, delay = 180, cancel = null) {
    clearTimeout(timer);
    onCancel = cancel; btn.hidden = !cancel; btn.disabled = false; btn.textContent = T('busy.abbrechen');
    el.querySelector('.busy-title').textContent = title;
    el.querySelector('.busy-sub').textContent = sub;
    el.classList.toggle('spin', !determinate);
    set(0);
    startedAt = performance.now();
    if (visible) return;
    timer = setTimeout(() => { el.hidden = false; toTop(true); visible = true; document.body.classList.add('busy'); }, delay);
  }
  /** Show/hide in the top layer (popover), so the indicator is never hidden behind an open dialog.
      Shown again each time, so it lies above a dialog that was opened after it. */
  function toTop(on) {
    if (!el.showPopover) return;                    // older browser: plain fixed element
    try {
      if (el.matches(':popover-open')) el.hidePopover();
      if (on) el.showPopover();
    } catch (e) { /* not connected or not supported: the fixed element still shows */ }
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
    const wait = Math.max(0, 250 - (performance.now() - startedAt));   // show 100 % briefly, no flicker
    setTimeout(() => { el.hidden = true; toTop(false); visible = false; document.body.classList.remove('busy'); }, Math.min(wait, 250) + 120);
  }
  return { show, progress, hide };
})();

/* Small loading indicator (spinning circle) for calculations that take a moment – e.g. filters, events, analysis.
 * The rotation runs as a CSS animation on the graphics card and keeps turning while JavaScript is busy. */
const Spin = (() => {
  const el = $('spin'), lbl = $('spinLbl');
  let depth = 0;
  const paint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  /** Run fn; with a loading indicator from `work` values on (default: always) */
  async function run(label, fn, work = Infinity) {
    if (work < 250000) return fn();                  // small data: immediately, without indicator
    depth++;
    lbl.textContent = label;
    el.hidden = false;
    document.body.classList.add('working');
    await paint();                                   // make the indicator visible first, then calculate
    try { return await fn(); } finally {
      if (--depth === 0) { el.hidden = true; document.body.classList.remove('working'); }
    }
  }
  return { run };
})();

/* Non-blocking loading bar for one area (report preview, analysis, curve table): a thin bar along the top edge of
 * the area, with a percentage when known, otherwise running. The old content stays visible, slightly dimmed;
 * everything stays usable. Appears only after a short delay, so quick updates do not flicker.
 *   const ld = Loading.start($('rpPrev'));  ld.progress(40);  ld.done();
 * A new start() on the same area replaces the previous one. */
const Loading = (() => {
  const active = new Map();                          // area element -> current handle
  function start(area, { delay = 150, label = '' } = {}) {
    const prev = active.get(area);
    if (prev) prev.done();
    let bar = null, timer = 0, finished = false;
    const show = () => {
      if (finished) return;
      bar = document.createElement('div');
      bar.className = 'ld-bar run';
      bar.innerHTML = '<i></i>' + (label ? `<span class="ld-lbl"></span>` : '');
      if (label) bar.querySelector('.ld-lbl').textContent = label;
      area.classList.add('ld-area', 'ld-dim');
      area.appendChild(bar);
    };
    timer = setTimeout(show, delay);
    const h = {
      progress(p, text) {
        if (finished) return;
        if (!bar) { clearTimeout(timer); show(); }
        bar.classList.remove('run');
        bar.querySelector('i').style.width = clamp(p, 0, 100) + '%';
        if (text != null) {
          let l = bar.querySelector('.ld-lbl');
          if (!l) { l = document.createElement('span'); l.className = 'ld-lbl'; bar.appendChild(l); }
          l.textContent = text;
        }
      },
      done() {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (bar) bar.remove();
        area.classList.remove('ld-dim');
        if (active.get(area) === h) active.delete(area);
      },
    };
    active.set(area, h);
    return h;
  }
  /** Run fn(handle) with a loading bar on area */
  async function run(area, fn, opts) {
    const h = start(area, opts);
    try { return await fn(h); } finally { h.done(); }
  }
  return { start, run };
})();
