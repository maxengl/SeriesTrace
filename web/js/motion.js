// SPDX-License-Identifier: MIT
/* SeriesTrace – graphics detection and animations.
 *
 * GPU: detects WebGL/WebGPU and the graphics driver (display only + decision about animations).
 * Calculations stay on the processor with 64-bit precision – graphics cards mostly calculate with 32 bits
 * only and would change statistics and filter results. Drawing the curves is already hardware-accelerated
 * by the browser when a graphics card is available.
 *
 * Motion: animations according to the setting “automatic / on / off”. Automatic follows the Windows setting
 * “Animation effects” (prefers-reduced-motion), the graphics driver (off for pure software rendering, e.g.
 * Remote Desktop) and the measured drawing time.
 */
'use strict';

const GPU = (() => {
  const info = { webgl: 0, webgpu: false, renderer: '', software: false, done: false };
  function shortName(r) {
    // “ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)” → “NVIDIA GeForce RTX 3060”
    const m = /^ANGLE \(([^,]*),\s*(.*?)(?:\s+Direct3D.*|\s+\(0x[0-9a-f]+\).*|\s+OpenGL.*|\s+Vulkan.*)?(?:,\s*[^,]*)?\)$/i.exec(r);
    return (m ? m[2] : r).replace(/\s+/g, ' ').trim();
  }
  function detect() {
    try {
      const c = document.createElement('canvas');
      let gl = c.getContext('webgl2'), v = 2;
      if (!gl) { gl = c.getContext('webgl'); v = gl ? 1 : 0; }
      info.webgl = v;
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        info.renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
        const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      }
    } catch (e) { /* no graphics interface */ }
    info.webgpu = !!navigator.gpu;
    info.software = !info.webgl || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(info.renderer);
    const sw = /swiftshader|llvmpipe|softpipe|microsoft basic render driver/i.exec(info.renderer);
    info.name = sw ? sw[0] : info.renderer ? shortName(info.renderer) : '';
    info.done = true;
    return info;
  }
  return { info, detect };
})();

const Motion = (() => {
  const mq = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false, addEventListener() {} };
  let mode = 'auto', anim = 0, inGlide = false;
  const draws = [];                                  // last drawing times (ms)
  const ghosts = new Map();                          // hidden curves that are just fading out

  function systemAllows() { return !mq.matches; }
  function slowDrawing() {
    if (draws.length < 4) return false;
    const s = [...draws].sort((a, b) => a - b);
    return s[s.length >> 1] > 45;                    // median > 45 ms → no smooth animation possible
  }
  function enabled() {
    if (mode === 'off') return false;
    if (mode === 'on') return true;
    return systemAllows() && !GPU.info.software && !slowDrawing();
  }
  function apply() { document.body.classList.toggle('no-motion', !enabled()); }
  if (mq.addEventListener) mq.addEventListener('change', apply);
  function setMode(m) { mode = m === 'on' || m === 'off' ? m : 'auto'; apply(); }
  function noteDraw(ms) { draws.push(ms); if (draws.length > 15) draws.shift(); }
  function drawMs() { if (!draws.length) return null; const s = [...draws].sort((a, b) => a - b); return s[s.length >> 1]; }

  const ease = (x) => 1 - Math.pow(1 - x, 3);
  function tween(ms, fn, done) {
    const start = performance.now();
    let id = 0;
    const step = (now) => {
      const p = Math.min(1, (now - start) / ms);
      fn(ease(p));
      if (p < 1) id = requestAnimationFrame(step); else if (done) done();
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }

  function cancel() { if (anim) { anim(); anim = 0; } }
  function glideActive() { return inGlide; }

  /** Move the view smoothly to [t0, t1] (centre linear, width logarithmic – feels natural when zooming) */
  function glide(t0, t1) {
    cancel();
    if (!S.view || !enabled()) { setView(t0, t1); return; }
    const from = { ...S.view };
    setView(t0, t1);                                  // determine the target including limits
    const to = { ...S.view };
    if (Math.abs(to.t0 - from.t0) + Math.abs(to.t1 - from.t1) < 1) return;
    const l0 = Math.log(from.t1 - from.t0), l1 = Math.log(to.t1 - to.t0);
    const c0 = (from.t0 + from.t1) / 2, c1 = (to.t0 + to.t1) / 2;
    const move = (e) => {
      const w = Math.exp(l0 + (l1 - l0) * e), c = c0 + (c1 - c0) * e;
      inGlide = true; try { setView(c - w / 2, c + w / 2); } finally { inGlide = false; }
    };
    move(0);
    anim = tween(300, move, () => { anim = 0; inGlide = true; try { setView(to.t0, to.t1); } finally { inGlide = false; } });
  }

  /** Draw the curves in from left to right after loading */
  function reveal() {
    if (!enabled()) { S.reveal = 1; return; }
    S.reveal = 0;
    tween(650, (e) => { S.reveal = e; scheduleBase(); }, () => { S.reveal = 1; scheduleBase(); });
  }

  /** Cross-fade a curve when it is shown or hidden */
  function fade(c, show) {
    if (!enabled()) { c._alpha = 1; ghosts.delete(c.id); return; }
    const a0 = c._alpha ?? (show ? 0 : 1), a1 = show ? 1 : 0;
    if (!show) ghosts.set(c.id, c); else ghosts.delete(c.id);
    if (c._fadeStop) c._fadeStop();
    c._fadeStop = tween(220, (e) => { c._alpha = a0 + (a1 - a0) * e; scheduleBase(); }, () => {
      c._fadeStop = null; c._alpha = show ? 1 : 0;
      if (!show) ghosts.delete(c.id);
      scheduleBase();
    });
  }
  function fading() { return [...ghosts.values()].filter((c) => !c.visible); }

  return { setMode, enabled, systemAllows, noteDraw, drawMs, glide, cancel, glideActive, reveal, fade, fading, apply, get mode() { return mode; } };
})();
