// SPDX-License-Identifier: MIT
/* SeriesTrace – manage the calculation threads.
 *
 * Default: ONE background thread – long calculations no longer block the window.
 * With “Use several processor cores” (settings) several threads calculate in parallel, one per curve.
 * A new job with the same key (e.g. the filter of the same curve) cancels the old one.
 * Without worker support the calculation runs directly in the window as before.
 */
'use strict';

const Compute = (() => {
  let size = 1, nextId = 1, supported = typeof Worker !== 'undefined';
  const idle = [], busy = new Set(), queue = [];

  function spawn() {
    const w = new Worker('js/compute-worker.js');
    w.onmessage = (e) => finish(w, e.data);
    w.onerror = (e) => { e.preventDefault(); finish(w, { id: w.job && w.job.id, error: e.message || T('compute.fehlerImRechenThread') }); };
    w.postMessage({ lang: I18N.current });         // texts created in the worker use the same language
    return w;
  }

  function finish(w, msg) {
    const job = w.job;
    if (!job || msg.id !== job.id) return;
    w.job = null;
    busy.delete(w);
    if (idle.length + busy.size < size) idle.push(w); else w.terminate();
    if (msg.error) job.reject(new Error(msg.error)); else job.resolve(msg.r);
    pump();
  }

  function pump() {
    while (queue.length && (idle.length || busy.size + idle.length < size)) {
      const job = queue.shift();
      let w = idle.pop();
      if (!w) {
        try { w = spawn(); } catch (err) { supported = false; queue.unshift(job); drainSync(); return; }
      }
      w.job = job;
      busy.add(w);
      w.postMessage({ id: job.id, kind: job.kind, p: job.p }, job.transfer || []);
    }
  }

  /** Fallback: calculate in the window (same functions as in the worker) */
  function local(kind, p) {
    if (kind === 'filter') {
      const out = Filters.apply({ t: p.t, v: p.v, dt: p.dt, n: p.v.length }, p.cfg);
      return out ? { vf: out, info: out.info || '', replaced: out.replaced } : { vf: null };
    }
    if (kind === 'events') {
      const curves = p.ref ? [{ id: p.rule.refCurve, t: p.ref.t, v: p.ref.v, vf: null, n: p.ref.t.length, dt: p.ref.dt }] : [];
      return Filters.events({ id: -1, t: p.t, dt: p.dt, n: p.t.length }, p.vals, p.rule, curves);
    }
    if (kind === 'stats') return Filters.stats(p.t, p.v, 0, p.v.length, p.withSorted);
    if (kind === 'block') {
      const f = p.cfg ? Filters.apply({ t: p.t, v: p.v, dt: p.dt, n: p.v.length }, p.cfg) : null;
      return Filters.blockPass(p.t, f || p.v, p.opt, p);
    }
    if (kind === 'spectrum') return Filters.spectrum(p.t, p.v, 0, p.v.length, p.dt, p.opt);
    throw new Error(T('compute.unbekannteAufgabe') + kind);
  }
  function drainSync() {
    while (queue.length) {
      const job = queue.shift();
      try { job.resolve(local(job.kind, job.p)); } catch (err) { job.reject(err); }
    }
  }

  /** Cancel a job (waiting: remove; running: terminate the thread) */
  function cancel(key) {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].key === key) { queue[i].reject(Object.assign(new Error('abgebrochen'), { cancelled: true })); queue.splice(i, 1); }
    }
    for (const w of busy) {
      if (w.job && w.job.key === key) {
        const job = w.job;
        w.terminate(); busy.delete(w);
        job.reject(Object.assign(new Error('abgebrochen'), { cancelled: true }));
      }
    }
  }

  /** Run a job. key: the same key cancels the previous job (null = never cancel).
   *  transfer: arrays handed over instead of copied (fresh copies only – they are empty in the window afterwards) */
  function run(key, kind, p, transfer) {
    if (key != null) cancel(key);
    if (!supported) return new Promise((res, rej) => { try { res(local(kind, p)); } catch (err) { rej(err); } });
    return new Promise((resolve, reject) => {
      queue.push({ id: nextId++, key, kind, p, transfer: (transfer || []).map((a) => a.buffer), resolve, reject });
      pump();
    });
  }

  /** Number of calculation threads (1 = one background thread) */
  function setSize(n) {
    size = Math.max(1, n | 0);
    while (idle.length && idle.length + busy.size > size) idle.pop().terminate();
    pump();
  }

  const isCancel = (err) => !!(err && err.cancelled);
  return { run, cancel, setSize, isCancel, get size() { return size; } };
})();
