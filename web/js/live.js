// SPDX-License-Identifier: MIT
/* SeriesTrace – live mode for CSV folders.
 *
 * While on, the server is asked every few seconds for new data (/api/live). It reads files that grew or were
 * added and appends values newer than the current end of each curve. The window then fetches only the new
 * tail of each memory curve (work-file curves just refresh their window).
 *
 * "Follow": the view keeps its duration and moves with the newest data. Zooming or panning away from the end
 * pauses following; clicking "Live" again jumps back to the end. Settings: S.settings.live.
 */
'use strict';

const Live = (() => {
  let timer = 0, busy = false, following = true, selfMove = false, lastCheck = 0, lastAdded = 0, lastHeavy = 0;

  const cfg = () => S.settings.live || (S.settings.live = { on: false, interval: 5, follow: true });
  /** Is the right edge of the view at the end of the data? (small tolerance) */
  const atEnd = () => !!(S.view && S.full && S.view.t1 >= S.full.t1 - (S.view.t1 - S.view.t0) * 0.02);

  function arm() {
    clearTimeout(timer);
    if (cfg().on && S.curves.length) timer = setTimeout(tick, Math.max(1, +cfg().interval || 5) * 1000);
  }

  function moveView(t0, t1) { selfMove = true; try { setView(t0, t1); } finally { selfMove = false; } }
  function jumpToEnd() {
    if (!S.view || !S.full) return;
    const span = S.view.t1 - S.view.t0;
    selfMove = true;
    try { Motion.glide(S.full.t1 - span, S.full.t1); } finally { selfMove = false; }
  }

  function turnOn() {
    if (!S.curves.length) { setStatus(T('live.noData')); return; }
    cfg().on = true; following = cfg().follow !== false;
    saveSettings();
    jumpToEnd();
    arm(); render();
    setStatus(T('live.status.on', { s: cfg().interval }));
    tick();
  }
  function turnOff() {
    cfg().on = false; clearTimeout(timer); saveSettings(); render();
    setStatus(T('live.status.off'));
  }

  async function tick() {
    if (!cfg().on) return;
    if (busy || document.body.classList.contains('working') || document.body.classList.contains('busy')) { arm(); return; }   // not while loading
    busy = true;
    try {
      const r = await api('/api/live', {});
      lastCheck = Date.now(); lastAdded = 0;
      if (r.reload) {
        setStatus(T('live.reload'));
        const end = following && atEnd();
        await openFolder(S.settings.lastFolder);
        if (end) jumpToEnd();
      } else if (r.changed && r.changed.length) await apply(r.changed);
    } catch (e) {
      setStatus(T('live.error', { msg: e.message }));
    } finally {
      busy = false; arm(); render();
    }
  }

  /** Fetch part of a memory curve from index `from` on */
  async function tail(id, part, from) {
    const buf = await (await fetch(`/api/series?id=${id}&part=${part}&from=${from}`, { headers: authHeaders() })).arrayBuffer();
    return new Float64Array(buf, 8, new DataView(buf).getUint32(0, true));
  }
  /**
   * Append `add` to `arr`. Arrays get spare capacity so that most ticks do not copy everything; the spare part
   * is only written if no other curve uses the same buffer with a different length (shared time axes).
   */
  function grow(arr, add, exclusive) {
    const n = arr.length, m = n + add.length, buf = arr.buffer;
    if (exclusive && arr.byteOffset === 0 && buf.byteLength >= m * 8) {
      const out = new Float64Array(buf, 0, m);
      out.set(add, n);
      return out;
    }
    const big = new Float64Array(Math.ceil(m * 1.25) + 1024);
    big.set(arr); big.set(add, n);
    return big.subarray(0, m);
  }

  async function apply(metas) {
    const follow = cfg().follow !== false && following && atEnd();
    const span = S.view ? S.view.t1 - S.view.t0 : 0;
    const groups = new Map();                     // new time key -> curves (shared time axis)
    for (const m of metas) {
      const c = S.curves.find((x) => x.id === m.id);
      if (!c) continue;
      if (!groups.has(m.tkey)) groups.set(m.tkey, []);
      groups.get(m.tkey).push({ c, m });
    }
    for (const list of groups.values()) {
      const lazy = list.filter((x) => x.c.lazy), mem = list.filter((x) => !x.c.lazy);
      for (const { c, m } of lazy) Object.assign(c, { n: m.n, tmax: m.tmax, vmin: m.vmin, vmax: m.vmax, segments: m.segments, files: m.files, tkey: m.tkey, win: null });
      if (!mem.length) continue;
      const first = mem[0].c, oldN = first.t.length;
      const tAdd = await tail(first.id, 't', oldN);
      // the time buffer may be grown in place only if exactly this group uses it
      const users = S.curves.filter((x) => !x.lazy && x.t && x.t.buffer === first.t.buffer);
      const exclusive = users.length === mem.length && mem.every(({ c }) => c.t.length === oldN);
      const t = grow(first.t, tAdd, exclusive);
      for (const { c, m } of mem) {
        const vAdd = await tail(c.id, 'v', c.v.length);
        c.v = grow(c.v, vAdd, true);
        c.t = t;
        lastAdded += vAdd.length;
        Object.assign(c, { n: m.n, tmax: m.tmax, vmin: m.vmin, vmax: m.vmax, segments: m.segments, files: m.files, tkey: m.tkey });
        c._fx = null;
      }
    }
    // work-file curves: new overview and window
    const lazyCurves = metas.map((m) => S.curves.find((x) => x.id === m.id)).filter((c) => c && c.lazy);
    if (lazyCurves.length) { Lazy.clear(); await Lazy.init(lazyCurves); }
    // extend the data range
    const withData = S.curves.filter((c) => c.n > 0 && !c.calc);
    S.full = { t0: Math.min(...withData.map((c) => c.tmin)), t1: Math.max(...withData.map((c) => c.tmax)) };
    // filters / events: recompute, but not more often than they take time (large curves stay responsive)
    const now = performance.now();
    if (now - lastHeavy > 3000) {
      lastHeavy = now;
      const changed = metas.map((m) => S.curves.find((x) => x.id === m.id)).filter(Boolean);
      await Promise.all(changed.map((c) => filterCurve(c)));
      applyCalcCurves();
      await recomputeHighlightsAsync();
      lastHeavy = performance.now() + (performance.now() - now) * 2;
    }
    if (follow && span) moveView(S.full.t1 - span, S.full.t1);
    else for (const f of S.listeners) f();
    renderLegend();
    scheduleBase();
  }

  /** View changed by the user: pause following unless the view is (again) at the end */
  function onView() {
    if (selfMove || !cfg().on) return;
    const was = following;
    following = atEnd();
    if (was !== following) render();
  }

  function render() {
    const on = !!cfg().on, paused = on && (!following || cfg().follow === false);
    const btn = $('tbLive');
    btn.classList.toggle('is-live', on);
    btn.classList.toggle('is-paused', paused);
    $('tbLiveText').textContent = T(paused ? 'live.btn.paused' : 'live.btn');
    // play/pause while live mode is on: pause keeps the view where it is (new values are still read in),
    // play jumps back to the newest values and follows them again
    const pp = $('tbLivePause');
    pp.hidden = !on;
    pp.querySelector('use').setAttribute('href', paused ? '#i-play' : '#i-pause');
    pp.dataset.tip = T(paused ? 'live.play.tip' : 'live.pause.tip');
    pp.classList.toggle('is-paused', paused);
    $('liveInterval').value = String(cfg().interval || 5);
    $('liveFollow').checked = cfg().follow !== false;
    const time = lastCheck ? new Date(lastCheck).toLocaleTimeString(LOCALE) : '–';
    $('liveInfo').textContent = !on ? T('live.info.off') : paused && cfg().follow !== false ? T('live.info.paused')
      : T('live.info.on', { time, added: lastAdded ? T('live.info.added', { n: lastAdded.toLocaleString(LOCALE) }) : '' });
  }

  $('tbLive').onclick = () => {
    if (!cfg().on) { turnOn(); return; }
    if (!following && cfg().follow !== false) { following = true; jumpToEnd(); render(); return; }
    turnOff();
  };
  $('tbLivePause').onclick = () => {
    if (!cfg().on) return;
    const paused = !following || cfg().follow === false;
    if (paused) {
      if (cfg().follow === false) { cfg().follow = true; saveSettings(); }
      following = true; jumpToEnd();
    } else following = false;
    render();
  };
  $('tbLiveMenu').onclick = (e) => { e.stopPropagation(); const m = $('menuLive'); closeMenus(m); m.hidden = !m.hidden; render(); };
  $('liveInterval').onchange = () => { cfg().interval = +$('liveInterval').value; saveSettings(); arm(); render(); };
  $('liveFollow').onchange = () => {
    cfg().follow = $('liveFollow').checked; saveSettings();
    if (cfg().follow) { following = true; if (cfg().on) jumpToEnd(); }
    render();
  };
  S.listeners.push(onView);

  return {
    /** After loading a folder: keep polling if live mode is on */
    afterLoad() { if (cfg().on) { following = true; arm(); } render(); },
    /** After opening a work state */
    restore() { if (cfg().on) { following = cfg().follow !== false; jumpToEnd(); arm(); } else clearTimeout(timer); render(); },
    render,
  };
})();
Live.render();
