# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Maximilian Engl
"""SeriesTrace - reading large CSV files on several processor cores (optional, off by default).

A large file is split at line boundaries into blocks of equal size. Every helper process reads one block with
the same routine as normal loading (csvdata._wide_rows); then the parts are joined in the right order. The
result is identical to reading on one core.

Protecting the system:
* Helper processes run with low priority - other programs take precedence.
* The default is half of the cores, at most all cores but one.
* If there is not enough free memory, the file is read on one core.
* On any problem (e.g. line breaks inside quotes, unusual encoding) the file is automatically read
  on one core as before.
"""
from __future__ import annotations

import csv
import io
import multiprocessing as mp
import os
import sys
import time

from texts import t

MIN_FILE_BYTES = 16 << 20          # splitting only pays off from 16 MB on
SINK_BLOCK_BYTES = 32 << 20        # work-file mode: smaller blocks, only a few of them in memory at a time
MIN_BLOCK_BYTES = 8 << 20          # blocks of at least 8 MB


# ---------------------------------------------------------------- computer information
def cpu_count() -> int:
    return os.cpu_count() or 1


def effective_workers(requested) -> int:
    """Requested number of cores -> cores actually used: empty/0 = half, at most all cores but one."""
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
    except Exception:                    # noqa: BLE001 - only an estimate
        return None
    return None


def info(requested=None) -> dict:
    return {"cores": cpu_count(), "effective": effective_workers(requested), "memAvailable": available_memory()}


# ---------------------------------------------------------------- priority
def lower_priority(thread_only: bool = False):
    """Low priority: "Below normal" on Windows. Returns a function that restores the priority."""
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
    except Exception:                    # noqa: BLE001 - the priority is only a precaution
        pass
    return lambda: None


# ---------------------------------------------------------------- blocks
class _Range(io.RawIOBase):
    """Reads only the byte range [a, b) of a file."""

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
    """Encoding for the first block and for all further ones (without BOM) plus the line ending as bytes."""
    e = enc.lower().replace("_", "-")
    if e == "utf-16":
        le = not head.startswith(b"\xfe\xff")
        return enc, ("utf-16-le" if le else "utf-16-be"), (b"\n\x00" if le else b"\x00\n"), 2
    if e in ("utf-16-le", "utf-16le"):
        return enc, enc, b"\n\x00", 2
    if e in ("utf-16-be", "utf-16be"):
        return enc, enc, b"\x00\n", 2
    if e.startswith("utf-32"):
        return None                                   # rare - do not split
    if e == "utf-8-sig":
        return enc, "utf-8", b"\n", 1
    return enc, enc, b"\n", 1


def _boundaries(path, size, parts, nl, unit):
    """Split points directly after a line ending (for UTF-16 at an even byte position)."""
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
                    return None                       # no line ending found -> do not split
                if unit == 1 or (pos + i) % 2 == 0:
                    break
                i += 1
            cuts.append(pos + i + len(nl))
    cuts.append(size)
    if any(b <= a for a, b in zip(cuts, cuts[1:])):
        return None
    return cuts


def _size(path) -> int:
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


# ---------------------------------------------------------------- helper process
_SLOTS = None


def _init_worker(slots):
    global _SLOTS
    _SLOTS = slots
    lower_priority()


def _read_block(job):
    """Read one block (runs in the helper process)."""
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
            next(rows, None)                          # header row

        def progress(n):
            if _SLOTS is not None and k < len(_SLOTS):    # work-file mode has more blocks than slots
                _SLOTS[k] = n
        res = _wide_rows(rows, setup, TimeParser(timeformat), _make_number_parser(decimal_comma),
                         progress, first_ok=(k > 0))
        # multi-line entries (line break inside quotes) -> block boundaries not safe -> read normally
        if reader.line_num != nrec[0]:
            return None
        return res
    finally:
        text.close()


def _parse_whole(job):
    """Read one whole (small) file in a helper process: many files are then read at the same time."""
    from csvdata import parse_file
    path, options = job
    return path, parse_file(path, options)


# ---------------------------------------------------------------- control
class ParallelReader:
    """Keeps the helper processes for the duration of one load (they are stopped afterwards)."""

    def __init__(self, workers: int):
        self.workers = max(1, int(workers))
        self._pool = None
        self._slots = None
        self.note = ""                               # note for the file list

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

    def parse_files(self, paths, options, on_done=None, stop=None) -> dict:
        """Read several whole files at the same time, one per helper process (many small files: each is too
        small to be split, but together they keep all cores busy). Returns {path: ParsedFile}.
        on_done(path) is called for every finished file; stop() -> True ends early (the rest is not read)."""
        out = {}
        if self.workers < 2 or len(paths) < 2:
            return out
        if stop and stop():
            return out
        pool = self._ensure()
        # large files first, so the processes finish at about the same time
        jobs = sorted(((p, options) for p in paths), key=lambda j: -_size(j[0]))
        it = pool.imap_unordered(_parse_whole, jobs, chunksize=1)
        for _ in range(len(jobs)):
            # wait in short steps, so that "cancel" is noticed at once – also while the helper processes are
            # still starting (slow for the EXE under Windows) and no file is finished yet
            while True:
                if stop and stop():
                    return out
                try:
                    path, pf = it.next(timeout=0.25)
                    break
                except mp.TimeoutError:
                    continue
            out[path] = pf
            if on_done:
                on_done(path)
        return out

    def plan(self, path, total_lines, ncols):
        """Number of blocks for a file (1 = read on one core) and a note if applicable."""
        size = os.path.getsize(path)
        if self.workers < 2 or size < MIN_FILE_BYTES:
            return 1, ""
        parts = min(self.workers, max(1, size // MIN_BLOCK_BYTES))
        if parts < 2:
            return 1, ""
        need = total_lines * max(1, ncols) * 8 * 2.5 + (200 << 20)   # result + intermediate state while joining
        free = available_memory()
        if free is not None and free < need:
            return 1, t("srv.par.lowMemory")
        return parts, ""

    def read_wide(self, path, enc, setup, *, delim, decimal_comma, timeformat, skip, has_header,
                  progress=None, total=0, sink=None):
        """Reads the data part in parallel. Result as csvdata._wide_rows or None (then read normally).

        sink (work-file mode): the file is cut into many smaller blocks; every finished block is handed to
        sink(block_result) in file order and released right away, so the memory stays bounded while all cores
        work. Returns True when done in this mode."""
        ncols = len(setup["vcols"]) + len(setup["groups"])
        if sink is not None:
            size = os.path.getsize(path)
            if self.workers < 2 or size < MIN_FILE_BYTES:
                return None
            parts = max(self.workers, size // SINK_BLOCK_BYTES)
            note = ""
        else:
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
        if sink is not None:
            return self._read_into(pool, jobs, sink, progress, total)
        try:
            ar = pool.map_async(_read_block, jobs)
            while not ar.ready():
                ar.wait(0.2)
                if progress and total:
                    progress(min(1.0, sum(self._slots) / total))   # may raise LoadCancelled
            results = ar.get()
            if any(r is None for r in results):
                self.note = t("srv.par.multiline")
                return None
        except BaseException as exc:
            from csvdata import LoadCancelled
            self.close(kill=True)
            if isinstance(exc, (LoadCancelled, KeyboardInterrupt)):
                raise
            self.note = t("srv.par.failed")
            return None
        self.note = t("srv.par.done", n=len(jobs))
        return _combine(results, len(setup["groups"]), setup["owners"])


    def _read_into(self, pool, jobs, sink, progress, total):
        """Work-file mode: blocks are read by all cores, consumed in order and written to the work file."""
        done = 0
        try:
            for res in pool.imap(_read_block, jobs):
                if res is None:                          # multi-line records: block boundaries not safe
                    self.note = t("srv.par.multiline")
                    return None
                done += res[4] + res[5]
                sink(res)
                if progress and total:
                    progress(min(1.0, done / total))   # may raise LoadCancelled
        except BaseException as exc:
            from csvdata import LoadCancelled
            self.close(kill=True)
            if isinstance(exc, (LoadCancelled, KeyboardInterrupt)):
                raise
            self.note = t("srv.par.failed")
            return None
        self.note = t("srv.par.done", n=self.workers)
        return True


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
        results[i] = None                              # release the memory of the block right away
    return gt, own, vs, units, rows, skipped
