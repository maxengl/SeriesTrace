// SPDX-License-Identifier: MIT
/* SeriesTrace – Berechnete Kurven: eigener, sicherer Formel-Parser (kein eval)
 *
 * Syntax:  [Kurvenname] * 2 + abs([Andere Kurve]) / 1000
 * Operatoren: + - * / ^ ( )   Vergleiche: > < >= <= == != (Ergebnis 1/0)
 * Funktionen: abs sqrt ln log10 exp round floor ceil min max if(bedingung; dann; sonst)
 *             (Argumente mit ; oder , trennen)
 * Zeitbasis: Zeitstempel der ersten verwendeten Kurve; andere Kurven werden linear interpoliert.
 */
'use strict';

const Formula = (() => {
  const FUNCS = {
    abs: [1, Math.abs], sqrt: [1, Math.sqrt], ln: [1, Math.log], log10: [1, Math.log10], exp: [1, Math.exp],
    round: [1, Math.round], floor: [1, Math.floor], ceil: [1, Math.ceil],
    min: [2, Math.min], max: [2, Math.max], if: [3, (c, a, b) => (c ? a : b)],
  };
  const PREC = { '==': 1, '!=': 1, '<': 2, '>': 2, '<=': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5, 'neg': 4.5 };
  const RIGHT = { '^': true, 'neg': true };

  function tokenize(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '[') {
        const j = src.indexOf(']', i + 1);
        if (j < 0) throw new Error('Fehlende schließende Klammer ] bei Kurvenname');
        out.push({ k: 'ref', v: src.slice(i + 1, j).trim() }); i = j + 1; continue;
      }
      const num = /^(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/.exec(src.slice(i));
      if (num) { out.push({ k: 'num', v: parseFloat(num[1]) }); i += num[1].length; continue; }
      const id = /^([a-zA-Z_][a-zA-Z0-9_]*)/.exec(src.slice(i));
      if (id) {
        const name = id[1].toLowerCase();
        if (name === 'pi') out.push({ k: 'num', v: Math.PI });
        else if (FUNCS[name]) out.push({ k: 'fn', v: name });
        else throw new Error(`Unbekannte Funktion „${id[1]}“ – Kurvennamen bitte in [eckige Klammern] setzen`);
        i += id[1].length; continue;
      }
      const two = src.slice(i, i + 2);
      if (['>=', '<=', '==', '!='].includes(two)) { out.push({ k: 'op', v: two }); i += 2; continue; }
      if ('+-*/^<>'.includes(ch)) { out.push({ k: 'op', v: ch }); i++; continue; }
      if (ch === '(' || ch === ')') { out.push({ k: ch }); i++; continue; }
      if (ch === ';' || ch === ',') { out.push({ k: 'sep' }); i++; continue; }
      throw new Error(`Unerwartetes Zeichen „${ch}“`);
    }
    return out;
  }

  /** Shunting-Yard -> Umgekehrte polnische Notation */
  function toRPN(tokens) {
    const out = [], st = [];
    let prev = null;
    for (const t of tokens) {
      if (t.k === 'num' || t.k === 'ref') out.push(t);
      else if (t.k === 'fn') st.push(t);
      else if (t.k === 'op') {
        let op = t.v;
        if (op === '-' && (!prev || prev.k === 'op' || prev.k === '(' || prev.k === 'sep')) op = 'neg';
        else if (op === '+' && (!prev || prev.k === 'op' || prev.k === '(' || prev.k === 'sep')) { prev = t; continue; }
        while (op !== 'neg' && st.length) {        // Vorzeichen: nichts vom Stapel nehmen
          const top = st[st.length - 1];
          if (top.k !== 'op') break;
          if (PREC[top.v] > PREC[op] || (PREC[top.v] === PREC[op] && !RIGHT[op])) out.push(st.pop()); else break;
        }
        st.push({ k: 'op', v: op });
      } else if (t.k === '(') st.push(t);
      else if (t.k === 'sep') {
        while (st.length && st[st.length - 1].k !== '(') out.push(st.pop());
        if (!st.length) throw new Error('Trennzeichen ; außerhalb einer Funktion');
      } else if (t.k === ')') {
        while (st.length && st[st.length - 1].k !== '(') out.push(st.pop());
        if (!st.length) throw new Error('Klammern passen nicht zusammen');
        st.pop();
        if (st.length && st[st.length - 1].k === 'fn') out.push(st.pop());
      }
      prev = t;
    }
    while (st.length) {
      const t = st.pop();
      if (t.k === '(') throw new Error('Klammern passen nicht zusammen');
      out.push(t);
    }
    return out;
  }

  const OPS = {
    '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '^': (a, b) => Math.pow(a, b),
    '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b),
    '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b),
  };

  /** Formel übersetzen; liefert { refs:[Namen], run(values[]) } */
  function compile(src) {
    if (!src || !src.trim()) throw new Error('Bitte eine Formel eingeben');
    const rpn = toRPN(tokenize(src));
    const refs = [];
    for (const t of rpn) if (t.k === 'ref' && !refs.includes(t.v)) refs.push(t.v);
    // Stapeltiefe prüfen
    let depth = 0;
    for (const t of rpn) {
      if (t.k === 'num' || t.k === 'ref') depth++;
      else if (t.k === 'op') depth += t.v === 'neg' ? 0 : -1;
      else if (t.k === 'fn') depth -= FUNCS[t.v][0] - 1;
      if (depth < 1) throw new Error('Formel unvollständig (fehlt ein Wert oder Argument?)');
    }
    if (depth !== 1) throw new Error('Formel unvollständig oder zu viele Werte');
    const code = rpn.map((t) => (t.k === 'ref' ? { k: 'ref', i: refs.indexOf(t.v) } : t));
    const stack = new Float64Array(64);
    function run(vals) {
      let sp = 0;
      for (let i = 0; i < code.length; i++) {
        const t = code[i];
        if (t.k === 'num') stack[sp++] = t.v;
        else if (t.k === 'ref') stack[sp++] = vals[t.i];
        else if (t.k === 'op') {
          if (t.v === 'neg') stack[sp - 1] = -stack[sp - 1];
          else { const b = stack[--sp], a = stack[sp - 1]; stack[sp - 1] = OPS[t.v](a, b); }
        } else {
          const [n, f] = FUNCS[t.v];
          if (n === 1) stack[sp - 1] = f(stack[sp - 1]);
          else if (n === 2) { const b = stack[--sp]; stack[sp - 1] = f(stack[sp - 1], b); }
          else { const c = stack[--sp], b = stack[--sp]; stack[sp - 1] = f(stack[sp - 1], b, c); }
        }
      }
      return stack[0];
    }
    return { refs, run };
  }

  /** Kurve auf Zeitpunkte ts linear interpolieren (NaN außerhalb oder über Lücken) */
  function resample(c, ts) {
    const out = new Float64Array(ts.length).fill(NaN);
    const t = c.t, v = c.v, n = c.n, gap = c.dt ? c.dt * 10 : Infinity;
    if (!n) return out;
    let j = 0;
    for (let i = 0; i < ts.length; i++) {
      const x = ts[i];
      if (x < t[0] || x > t[n - 1]) continue;
      while (j < n - 1 && t[j + 1] <= x) j++;
      if (t[j] === x) { out[i] = v[j]; continue; }
      if (j >= n - 1) continue;
      const d = t[j + 1] - t[j];
      if (d > gap) continue;
      out[i] = v[j] + (x - t[j]) / d * (v[j + 1] - v[j]);
    }
    return out;
  }

  /** Berechnete Kurve auswerten -> { t, v } */
  function evaluate(def, curves) {
    const f = compile(def.formula);
    if (!f.refs.length) throw new Error('Die Formel muss mindestens eine [Kurve] verwenden');
    const src = f.refs.map((name) => {
      const c = curves.find((x) => x.name === name && x.t);
      if (!c) throw new Error(`Kurve „${name}“ nicht gefunden`);
      return c;
    });
    const base = src[0], ts = base.t;
    const cols = src.map((c, k) => (k === 0 ? c.v : resample(c, ts)));
    const tOut = new Float64Array(ts.length), vOut = new Float64Array(ts.length), row = new Float64Array(src.length);
    let m = 0;
    for (let i = 0; i < ts.length; i++) {
      let ok = true;
      for (let k = 0; k < cols.length; k++) { const x = cols[k][i]; if (x !== x) { ok = false; break; } row[k] = x; }
      if (!ok) continue;
      const y = f.run(row);
      if (!isFinite(y)) continue;
      tOut[m] = ts[i]; vOut[m] = y; m++;
    }
    return { t: tOut.slice(0, m), v: vOut.slice(0, m), refs: f.refs };
  }

  return { compile, evaluate, resample, FUNCS };
})();
