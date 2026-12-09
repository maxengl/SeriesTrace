# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Maximilian Engl
"""SeriesTrace – Einlesen großer CSV-Dateien auf mehreren Prozessorkernen (optional, standardmäßig aus).

Eine große Datei wird an Zeilengrenzen in gleich große Blöcke geteilt. Jeder Hilfsprozess liest einen Block mit
derselben Leseroutine wie beim normalen Einlesen (csvdata._wide_rows); danach werden die Teile in der richtigen
Reihenfolge zusammengesetzt. Das Ergebnis ist identisch mit dem Einlesen auf einem Kern.

Schutz des Systems:
* Hilfsprozesse laufen mit niedriger Priorität – andere Programme haben Vorrang.
* Standard ist die Hälfte der Kerne, höchstens alle Kerne bis auf einen.
* Reicht der freie Arbeitsspeicher nicht, wird auf einem Kern gelesen.
* Bei jedem Problem (z. B. Zeilenumbrüche in Anführungszeichen, ungewöhnliche Kodierung) wird
  automatisch wie bisher auf einem Kern gelesen.
"""
from __future__ import annotations

import csv
import io
import multiprocessing as mp
import os
import sys
import time

MIN_FILE_BYTES = 16 << 20          # erst ab 16 MB lohnt sich das Aufteilen
MIN_BLOCK_BYTES = 8 << 20          # Blöcke mindestens 8 MB


# ---------------------------------------------------------------- Rechner-Informationen
def cpu_count() -> int:
    return os.cpu_count() or 1


def effective_workers(requested) -> int:
    """Gewünschte Kernzahl -> tatsächlich genutzte: leer/0 = Hälfte, höchstens alle Kerne bis auf einen."""
    cores = cpu_count()
    limit = max(1, cores - 1)
    try:
        req = int(requested or 0)
    except (TypeError, ValueError):
        req = 0
    if req <= 0:
        req = max(1, cores // 2)
    return max(1, min(req, limit))


def available_memory():
    """Freier Arbeitsspeicher in Byte (None, wenn nicht ermittelbar)."""
    try:
        if sys.platform == "win32":
            import ctypes

            class MEMSTAT(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            st = MEMSTAT()
            st.dwLength = ctypes.sizeof(MEMSTAT)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
                return int(st.ullAvailPhys)
            return None
        with open("/proc/meminfo", encoding="ascii") as fh:
            for line in fh:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) * 1024
    except Exception:                    # noqa: BLE001 – nur eine Schätzung
        return None
    return None


def info(requested=None) -> dict:
    return {"cores": cpu_count(), "effective": effective_workers(requested), "memAvailable": available_memory()}


# ---------------------------------------------------------------- Priorität
def lower_priority(thread_only: bool = False):
    """Niedrige Priorität: unter Windows „Niedriger als normal“. Gibt eine Funktion zum Zurücksetzen zurück."""
    try:
        if sys.platform == "win32":
            import ctypes
            k32 = ctypes.windll.kernel32
            if thread_only:
                h = k32.GetCurrentThread()
                old = k32.GetThreadPriority(h)
                k32.SetThreadPriority(h, -1)             # THREAD_PRIORITY_BELOW_NORMAL
                return lambda: k32.SetThreadPriority(k32.GetCurrentThread(), old)
            k32.SetPriorityClass(k32.GetCurrentProcess(), 0x4000)   # BELOW_NORMAL_PRIORITY_CLASS
        elif not thread_only:
            os.nice(5)
    except Exception:                    # noqa: BLE001 – Priorität ist nur eine Vorsichtsmaßnahme
        pass
    return lambda: None


# ---------------------------------------------------------------- Blöcke
class _Range(io.RawIOBase):
    """Liest nur den Byte-Bereich [a, b) einer Datei."""

    def __init__(self, path, a, b):
        self._fh = open(path, "rb")
        self._fh.seek(a)
        self._left = b - a

    def readable(self):
        return True

    def readinto(self, buf):
        if self._left <= 0:
            return 0
        n = self._fh.readinto(memoryview(buf)[:min(len(buf), self._left)])
        self._left -= n
        return n

    def close(self):
        self._fh.close()
        super().close()


def _codecs(enc: str, head: bytes):
    """Kodierung für den ersten Block und für alle weiteren (ohne BOM) sowie das Zeilenende als Bytes."""
    e = enc.lower().replace("_", "-")
    if e == "utf-16":
        le = not head.startswith(b"\xfe\xff")
        return enc, ("utf-16-le" if le else "utf-16-be"), (b"\n\x00" if le else b"\x00\n"), 2
    if e in ("utf-16-le", "utf-16le"):
        return enc, enc, b"\n\x00", 2
    if e in ("utf-16-be", "utf-16be"):
        return enc, enc, b"\x00\n", 2
    if e.startswith("utf-32"):
        return None                                   # selten – nicht aufteilen
    if e == "utf-8-sig":
        return enc, "utf-8", b"\n", 1
    return enc, enc, b"\n", 1


def _boundaries(path, size, parts, nl, unit):
    """Teilungspunkte direkt hinter einem Zeilenende (bei UTF-16 auf gerader Byte-Position)."""
    cuts = [0]
    with open(path, "rb") as fh:
        for k in range(1, parts):
            pos = max(size * k // parts, cuts[-1] + 1)
            fh.seek(pos)
            buf = fh.read(1 << 20)
            i = 0
            while True:
                i = buf.find(nl, i)
                if i < 0:
                    return None                       # kein Zeilenende gefunden -> nicht aufteilen
                if unit == 1 or (pos + i) % 2 == 0:
                    break
                i += 1
            cuts.append(pos + i + len(nl))
    cuts.append(size)
    if any(b <= a for a, b in zip(cuts, cuts[1:])):
        return None
    return cuts


# ---------------------------------------------------------------- Hilfsprozess
_SLOTS = None


def _init_worker(slots):
    global _SLOTS
    _SLOTS = slots
    lower_priority()


def _read_block(job):
    """Einen Block lesen (läuft im Hilfsprozess)."""
    import itertools
    from csvdata import TimeParser, _make_number_parser, _wide_rows

    k, path, a, b, codec, delim, decimal_comma, timeformat, setup, skip, has_header = job
    raw = _Range(path, a, b)
    text = io.TextIOWrapper(io.BufferedReader(raw, 1 << 20), encoding=codec, errors="strict", newline=None)
    try:
        if k == 0:
            for _ in range(skip):
                text.readline()
        reader = csv.reader(text, delimiter=delim)
        nrec = [0]

        def records():
            for r in reader:
                nrec[0] += 1
                yield r
        rows = (r for r in records() if (r and r[0].strip()) or any(c.strip() for c in r))
        if k == 0 and has_header:
            next(rows, None)                          # Kopfzeile

        def progress(n):
            if _SLOTS is not None:
                _SLOTS[k] = n
        res = _wide_rows(rows, setup, TimeParser(timeformat), _make_number_parser(decimal_comma),
                         progress, first_ok=(k > 0))
        # Mehrzeilige Einträge (Zeilenumbruch in Anführungszeichen) -> Blockgrenzen nicht sicher -> normal lesen
        if reader.line_num != nrec[0]:
            return None
        return res
    finally:
        text.close()


# ---------------------------------------------------------------- Steuerung
class ParallelReader:
    """Hält die Hilfsprozesse für die Dauer eines Ladevorgangs (danach werden sie beendet)."""

    def __init__(self, workers: int):
        self.workers = max(1, int(workers))
        self._pool = None
        self._slots = None
        self.note = ""                               # Hinweis für die Dateiliste

    def _ensure(self):
        if self._pool is None:
            ctx = mp.get_context("spawn")
            self._slots = ctx.RawArray("q", self.workers)
            self._pool = ctx.Pool(self.workers, initializer=_init_worker, initargs=(self._slots,))
        return self._pool

    def close(self, kill: bool = False):
        if self._pool is not None:
            if kill:
                self._pool.terminate()
            else:
                self._pool.close()
            self._pool.join()
            self._pool = None

    def plan(self, path, total_lines, ncols):
        """Anzahl Blöcke für eine Datei (1 = auf einem Kern lesen) und ggf. ein Hinweis."""
        size = os.path.getsize(path)
        if self.workers < 2 or size < MIN_FILE_BYTES:
            return 1, ""
        parts = min(self.workers, max(1, size // MIN_BLOCK_BYTES))
        if parts < 2:
            return 1, ""
        need = total_lines * max(1, ncols) * 8 * 2.5 + (200 << 20)   # Ergebnis + Zwischenstand beim Zusammensetzen
        free = available_memory()
        if free is not None and free < need:
            return 1, "auf einem Kern gelesen (zu wenig freier Arbeitsspeicher)"
        return parts, ""

    def read_wide(self, path, enc, setup, *, delim, decimal_comma, timeformat, skip, has_header,
                  progress=None, total=0):
        """Liest den Datenteil parallel. Ergebnis wie csvdata._wide_rows oder None (dann normal lesen)."""
        ncols = len(setup["vcols"]) + len(setup["groups"])
        parts, note = self.plan(path, total or 0, ncols)
        self.note = note
        if parts < 2:
            return None
        with open(path, "rb") as fh:
            head = fh.read(4)
        cc = _codecs(enc, head)
        if not cc:
            return None
        first_codec, next_codec, nl, unit = cc
        cuts = _boundaries(path, os.path.getsize(path), parts, nl, unit)
        if not cuts:
            return None
        jobs = [(k, path, a, b, first_codec if k == 0 else next_codec, delim, decimal_comma, timeformat,
                 setup, skip, has_header) for k, (a, b) in enumerate(zip(cuts, cuts[1:]))]
        pool = self._ensure()
        for i in range(len(self._slots)):
            self._slots[i] = 0
        try:
            ar = pool.map_async(_read_block, jobs)
            while not ar.ready():
                ar.wait(0.2)
                if progress and total:
                    progress(min(1.0, sum(self._slots) / total))   # darf LoadCancelled auslösen
            results = ar.get()
            if any(r is None for r in results):
                self.note = "auf einem Kern gelesen (mehrzeilige Einträge)"
                return None
        except BaseException as exc:
            from csvdata import LoadCancelled
            self.close(kill=True)
            if isinstance(exc, (LoadCancelled, KeyboardInterrupt)):
                raise
            self.note = "auf einem Kern gelesen (paralleles Lesen nicht möglich)"
            return None
        self.note = f"parallel gelesen ({len(jobs)} Prozesse)"
        return _combine(results, len(setup["groups"]), setup["owners"])


def _combine(results, ngroups, owners):
    """Blockergebnisse in Reihenfolge zusammensetzen – exakt wie beim Lesen in einem Durchgang."""
    from array import array
    nv = len(owners)
    gt = [array("d") for _ in range(ngroups)]
    vs = [array("d") for _ in range(nv)]
    need_own = [any(r[1][j] is not None for r in results) for j in range(nv)]
    own = [array("d") if need_own[j] else None for j in range(nv)]
    rows = skipped = 0
    units = results[0][3] if results else None
    for i, (bgt, bown, bvs, _u, brows, bskip) in enumerate(results):
        for j in range(nv):
            if need_own[j]:
                own[j].extend(bown[j] if bown[j] is not None else bgt[owners[j]])
            vs[j].extend(bvs[j])
        for g in range(ngroups):
            gt[g].extend(bgt[g])
        rows += brows
        skipped += bskip
        results[i] = None                              # Speicher des Blocks sofort freigeben
    return gt, own, vs, units, rows, skipped
