# SPDX-License-Identifier: MIT
"""
SeriesTrace - work file ("Arbeitsdatei") for large data sets.

Small data sets stay completely in memory (unchanged behaviour). When the estimated memory demand exceeds the
configured limits, every curve is written to binary files in a per-session work directory instead:

    <work dir>/<session>/
        owner.lock        kept open while the session runs (prevents deletion by other instances on Windows)
        c<k>.t / c<k>.v   time stamps (ms) / values as little-endian float64, one file per chunk or curve
        L<id>.lod         not used on disk - the detail levels live in memory (about 3 % of the data size)

The browser window then only fetches what it shows:
    window(t0, t1, px)  -> raw values if few enough, otherwise min/max envelopes from the detail levels
    raw(t0, t1, limit)  -> original values of a time range (analysis, export) up to a size limit

Only the Python standard library is used (array, mmap, bisect). The work directory is deleted when the program
ends; directories left over after a crash are removed at the next start.
"""

from __future__ import annotations

import bisect
import math
import mmap
import os
import shutil
import struct
import sys
import tempfile
import time
from array import array

LITTLE = sys.byteorder == "little"
PER_BIN = 64              # average number of raw values per bin in the finest detail level
FACTOR = 4                # each coarser level merges 4 bins
RAW_VIEW = 200_000        # a window with at most this many raw values is sent unchanged
RAW_MIN, RAW_MAX = 10_000_000, 40_000_000   # bounds of the raw range per curve and request (see raw_limit)
BLOCK_VALUES = 4_000_000  # values per block for block-wise calculations (stage 3: several cores, bounded memory)
BLOCK = 1 << 20           # values per block when streaming through files

GiB = 1024 ** 3


_FIXED_LIMIT: int | None = None


def fix_raw_limit() -> int:
    """Fix the raw limit for the loaded data (called when a folder is opened). Free memory changes all the time;
    a limit that moves between "does it fit?" and "fetch it" would turn a planned full load into an error."""
    global _FIXED_LIMIT
    _FIXED_LIMIT = None
    _FIXED_LIMIT = raw_limit()
    return _FIXED_LIMIT


def raw_limit(free_ram: int | None = None) -> int:
    """Largest number of original values the window may fetch at once for one curve.

    The browser window has to hold them (16 bytes each, plus copies for the calculation threads), so the limit
    follows the free memory: 8 % of it, at least 10 and at most 40 million values. Larger ranges are calculated
    block by block instead (see BLOCK_VALUES)."""
    if free_ram is None and _FIXED_LIMIT is not None:
        return _FIXED_LIMIT
    if free_ram is None:
        try:
            import parallel
            free_ram = parallel.available_memory()
        except Exception:                                # noqa: BLE001 - only an estimate
            free_ram = None
    if not free_ram:
        return RAW_MIN
    return int(max(RAW_MIN, min(RAW_MAX, free_ram * 0.08 / 16)))


# ------------------------------------------------------------------------------------------------ decision
def decide(estimated_bytes: int, mode: str = "auto", limit_gb=1.0, ram_share=30.0, free_ram: int | None = None):
    """Decide whether a load should use the work file.

    estimated_bytes: rough memory demand (≈ size of the CSV files)
    mode: "auto" | "always" | "never"
    limit_gb / ram_share: thresholds; None or "" switches a threshold off
    Returns (use_disk: bool, reason: str) - reason is a short key for the status line.
    """
    if mode == "always":
        return True, "always"
    if mode == "never":
        return False, "never"
    try:
        lim = float(limit_gb) if limit_gb not in (None, "") else None
    except (TypeError, ValueError):
        lim = 1.0
    try:
        share = float(ram_share) if ram_share not in (None, "") else None
    except (TypeError, ValueError):
        share = 30.0
    if lim is not None and lim > 0 and estimated_bytes > lim * GiB:
        return True, "limit"
    if share is not None and share > 0 and free_ram and estimated_bytes > free_ram * share / 100:
        return True, "ram"
    return False, "small"


# ------------------------------------------------------------------------------------------------ work directory
def work_root() -> str:
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_CACHE_HOME") or os.path.join(
        os.path.expanduser("~"), ".cache")
    return os.path.join(base, "SeriesTrace", "work")


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)   # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        ctypes.windll.kernel32.CloseHandle(handle)
        return True
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def cleanup_stale(root: str | None = None) -> int:
    """Remove session directories of programs that are no longer running. Returns the number removed."""
    root = root or work_root()
    removed = 0
    try:
        names = os.listdir(root)
    except OSError:
        return 0
    for name in names:
        path = os.path.join(root, name)
        try:
            pid = int(name.split("-")[0])
        except ValueError:
            continue
        if pid == os.getpid() or _pid_alive(pid):
            continue
        shutil.rmtree(path, ignore_errors=True)        # fails silently for files still in use (Windows)
        if not os.path.exists(path):
            removed += 1
    return removed


class WorkDir:
    """Per-session directory; deleted by close()."""

    def __init__(self, root: str | None = None):
        root = root or work_root()
        os.makedirs(root, exist_ok=True)
        self.path = tempfile.mkdtemp(prefix=f"{os.getpid()}-", dir=root)
        self._lock = open(os.path.join(self.path, "owner.lock"), "w")
        self._lock.write(str(os.getpid()))
        self._lock.flush()
        self._n = 0

    def new_file(self, suffix: str) -> str:
        self._n += 1
        return os.path.join(self.path, f"c{self._n}{suffix}")

    def close(self) -> None:
        try:
            self._lock.close()
        except OSError:
            pass
        shutil.rmtree(self.path, ignore_errors=True)


# ------------------------------------------------------------------------------------------------ helpers
def write_array(path: str, arr, mode: str = "wb") -> int:
    """Write a float64 array (array('d') or memoryview) little-endian; returns number of values."""
    with open(path, mode) as fh:
        if LITTLE:
            fh.write(memoryview(arr).cast("B"))
        else:                                            # pragma: no cover - big-endian machines
            a = array("d", arr)
            a.byteswap()
            a.tofile(fh)
    return len(arr)


def read_array(path: str) -> array:
    a = array("d")
    with open(path, "rb") as fh:
        a.frombytes(fh.read())
    if not LITTLE:                                       # pragma: no cover
        a.byteswap()
    return a


class Mapped:
    """Read-only float64 view of a file (memory-mapped, so the OS decides what stays in RAM)."""

    def __init__(self, path: str):
        self.path = path
        self._fh = open(path, "rb")
        size = os.fstat(self._fh.fileno()).st_size
        self.n = size // 8
        self._mm = mmap.mmap(self._fh.fileno(), 0, access=mmap.ACCESS_READ) if size else None
        self.mv = memoryview(self._mm).cast("d") if self._mm else memoryview(array("d"))

    def __len__(self):
        return self.n

    def close(self):
        try:
            self.mv.release()
        except (AttributeError, ValueError):
            pass
        if self._mm is not None:
            self._mm.close()
        self._fh.close()


def is_sorted(t) -> bool:
    """True if time stamps never decrease (cheap check with C-level comparisons on slices)."""
    n = len(t)
    for a in range(0, n - 1, BLOCK):
        b = min(n, a + BLOCK + 1)
        s = t[a:b]
        if any(x > y for x, y in zip(s, s[1:])):
            return False
    return True


# ------------------------------------------------------------------------------------------------ detail levels
class Levels:
    """Min/max pyramid of one curve: level 0 has bins of width w0 (≈ PER_BIN values), each further level is
    FACTOR times coarser. Per bin: index, min, max, first and last valid value."""

    def __init__(self, t, v, dt=None):
        n = len(t)
        self.levels = []
        if not n:
            self.origin, self.w0 = 0.0, 1.0
            return
        span = t[n - 1] - t[0]
        typical = dt if dt and dt > 0 else span / max(1, n - 1)
        self.w0 = max(1.0, typical * PER_BIN)
        self.origin = math.floor(t[0] / self.w0) * self.w0
        self._build0(t, v, n)
        self._build_coarse()

    def _build0(self, t, v, n):
        idx, mn, mx, fv, lv = array("q"), array("d"), array("d"), array("d"), array("d")
        o, w = self.origin, self.w0
        i = 0
        while i < n:
            b = int((t[i] - o) // w)
            j = bisect.bisect_left(t, o + (b + 1) * w, i, n)
            if j <= i:
                j = i + 1
            s = v[i:j]
            tot = sum(s)
            if tot == tot:                               # no NaN in this bin (fast path, C-level)
                idx.append(b); mn.append(min(s)); mx.append(max(s)); fv.append(s[0]); lv.append(s[-1])
            else:
                ok = [x for x in s if x == x]
                if ok:
                    idx.append(b); mn.append(min(ok)); mx.append(max(ok)); fv.append(ok[0]); lv.append(ok[-1])
            i = j
        self.levels = [{"w": w, "idx": idx, "mn": mn, "mx": mx, "fv": fv, "lv": lv}]

    def _build_coarse(self):
        del self.levels[1:]
        while len(self.levels[-1]["idx"]) > 600:
            p = self.levels[-1]
            idx, mn, mx, fv, lv = array("q"), array("d"), array("d"), array("d"), array("d")
            cur = None
            for k in range(len(p["idx"])):
                b = p["idx"][k] // FACTOR
                if b != cur:
                    idx.append(b); mn.append(p["mn"][k]); mx.append(p["mx"][k]); fv.append(p["fv"][k])
                    lv.append(p["lv"][k]); cur = b
                else:
                    if p["mn"][k] < mn[-1]:
                        mn[-1] = p["mn"][k]
                    if p["mx"][k] > mx[-1]:
                        mx[-1] = p["mx"][k]
                    lv[-1] = p["lv"][k]
            if len(idx) == len(p["idx"]):
                break
            self.levels.append({"w": p["w"] * FACTOR, "idx": idx, "mn": mn, "mx": mx, "fv": fv, "lv": lv})

    def extend(self, t, v, start: int):
        """Live mode: values from index `start` on are new. Recompute from the last finest bin onwards."""
        n = len(t)
        if not self.levels:
            self.__init__(t, v)
            return
        L0 = self.levels[0]
        if L0["idx"]:
            last_b = L0["idx"][-1]
            i = bisect.bisect_left(t, self.origin + last_b * self.w0, 0, n)
            for key in ("idx", "mn", "mx", "fv", "lv"):
                L0[key].pop()
        else:
            i = 0
        tail = Levels.__new__(Levels)
        tail.origin, tail.w0 = self.origin, self.w0
        tail._build0(t[i:] if not isinstance(t, memoryview) else t[i:], v[i:], n - i)
        for key in ("idx", "mn", "mx", "fv", "lv"):
            L0[key].extend(tail.levels[0][key])
        self._build_coarse()

    def pick(self, max_w: float):
        """Coarsest level whose bins are at most max_w wide (None if even level 0 is too coarse)."""
        best = None
        for L in self.levels:
            if L["w"] <= max_w:
                best = L
            else:
                break
        return best

    def value_range(self):
        L = self.levels[-1] if self.levels else None
        if not L or not L["idx"]:
            return None, None
        return min(L["mn"]), max(L["mx"])


# ------------------------------------------------------------------------------------------------ curve on disk
class DiskCurve:
    """Curve whose values live in the work directory. Same metadata interface as csvdata.Curve."""

    __slots__ = ("id", "name", "unit", "files", "dt", "conflicts", "tkey", "segments",
                 "tpath", "vpath", "_t", "_v", "lod", "vmin", "vmax")

    def open(self):
        self._t = Mapped(self.tpath)
        self._v = Mapped(self.vpath)
        self.lod = Levels(self._t.mv, self._v.mv, self.dt)
        self.vmin, self.vmax = self.lod.value_range()

    def reopen(self):
        """After appending to the files (live mode): map the new size."""
        old = self._t.n
        self.close()
        self._t = Mapped(self.tpath)
        self._v = Mapped(self.vpath)
        if self.lod is None or old == 0:
            self.lod = Levels(self._t.mv, self._v.mv, self.dt)
        else:
            self.lod.extend(self._t.mv, self._v.mv, old)
        self.vmin, self.vmax = self.lod.value_range()

    def close(self):
        for m in (getattr(self, "_t", None), getattr(self, "_v", None)):
            if m is not None:
                m.close()

    @property
    def n(self) -> int:
        return self._t.n

    @property
    def t(self):
        return self._t.mv

    @property
    def v(self):
        return self._v.mv

    def meta(self) -> dict:
        n = self.n
        t = self._t.mv
        return {
            "id": self.id, "name": self.name, "unit": self.unit, "n": n,
            "tmin": t[0] if n else None, "tmax": t[n - 1] if n else None,
            "vmin": self.vmin, "vmax": self.vmax, "dt": self.dt, "files": self.files,
            "conflicts": self.conflicts, "tkey": self.tkey, "segments": self.segments,
            "lazy": True,
        }

    # -------------------------------------------------------------------------------- requests
    def index_range(self, t0: float, t1: float):
        t, n = self._t.mv, self._t.n
        return bisect.bisect_left(t, t0, 0, n), bisect.bisect_right(t, t1, 0, n)

    def window(self, t0: float, t1: float, px: int) -> bytes:
        """Data for drawing [t0, t1] on px pixel columns (with one value of margin on both sides)."""
        px = max(50, min(int(px or 1000), 20000))
        i0, i1 = self.index_range(t0, t1)
        i0, i1 = max(0, i0 - 1), min(self.n, i1 + 1)
        if i1 - i0 <= max(RAW_VIEW, px * 4):
            return _pack(0, 0.0, self._t.mv[i0:i1], self._v.mv[i0:i1])
        L = self.lod.pick((t1 - t0) / px / 4)            # ≥ 4 bins per pixel → same picture as with raw values
        if L is None:                                    # even the finest level is too coarse: raw (bounded)
            mid = (i0 + i1) // 2
            half = RAW_MIN // 2
            a, b = max(i0, mid - half), min(i1, mid + half)
            return _pack(0, 0.0, self._t.mv[a:b], self._v.mv[a:b])
        o, w = self.lod.origin, L["w"]
        idx = L["idx"]
        a = bisect.bisect_left(idx, int((t0 - o) // w) - 1)
        b = bisect.bisect_right(idx, int((t1 - o) // w) + 1)
        tt, vv = array("d"), array("d")
        for k in range(a, b):
            ts = o + idx[k] * w
            tt.extend((ts, ts + w * 0.25, ts + w * 0.5, ts + w * 0.75))
            vv.extend((L["fv"][k], L["mn"][k], L["mx"][k], L["lv"][k]))
        return _pack(1, w, tt, vv)

    def raw(self, t0: float, t1: float, limit: int | None = None):
        """Original values of [t0, t1]; None if the range holds more than `limit` values."""
        limit = raw_limit() if limit is None else limit
        i0, i1 = self.index_range(t0, t1)
        if i1 - i0 > limit:
            return None, i1 - i0
        return _pack(0, 0.0, self._t.mv[i0:i1], self._v.mv[i0:i1]), i1 - i0

    def block(self, i0: int, i1: int, margin: float = 0.0) -> bytes:
        """Values with index [i0, i1) for block-wise calculations, plus context around them: everything within
        `margin` ms before/after (so filters give the same result as on the whole curve) and one more value on
        each side (pairs across the block boundary, duration until the next value).
        Answer: uint32 n, uint32 o0, uint32 o1, uint32 0, n×t, n×v - the block itself is [o0, o1)."""
        n = self.n
        i0, i1 = max(0, min(i0, n)), max(0, min(i1, n))
        t = self._t.mv
        a, b = i0, i1
        if i1 > i0 and margin > 0:
            a = bisect.bisect_left(t, t[i0] - margin, 0, i0)
            b = bisect.bisect_right(t, t[i1 - 1] + margin, i1, n)
        a, b = max(0, a - 1), min(n, b + 1)
        head = struct.pack("<IIII", b - a, i0 - a, i1 - a, 0)
        return head + memoryview(t[a:b]).cast("B").tobytes() + memoryview(self._v.mv[a:b]).cast("B").tobytes()


def _pack(kind: int, w: float, t, v) -> bytes:
    """Binary answer: uint32 n, uint32 kind (0 = raw, 1 = envelope), float64 bin width, n×t, n×v (float64 LE)."""
    n = len(t)
    head = struct.pack("<IId", n, kind, w)
    if LITTLE:
        return head + memoryview(t).cast("B").tobytes() + memoryview(v).cast("B").tobytes()
    a, b = array("d", t), array("d", v)                  # pragma: no cover
    a.byteswap(); b.byteswap()
    return head + a.tobytes() + b.tobytes()


# ------------------------------------------------------------------------------------------------ spilling
class Spill:
    """Collects the parsed chunks of all files on disk while loading, then merges them per curve."""

    def __init__(self, work: WorkDir):
        self.work = work
        self._tfiles = {}                 # id(time array) -> (path, n, t0, t1, sorted) for the current file

    def begin_file(self):
        self._tfiles = {}

    def put(self, t, v):
        """Write one curve chunk of the current file; time arrays shared by several curves are written once."""
        key = id(t)
        hit = self._tfiles.get(key)
        if hit is None:
            tp = self.work.new_file(".t")
            write_array(tp, t)
            hit = (tp, len(t), t[0] if len(t) else 0.0, t[-1] if len(t) else 0.0, is_sorted(t))
            self._tfiles[key] = hit
        vp = self.work.new_file(".v")
        write_array(vp, v)
        return {"t": hit[0], "v": vp, "n": hit[1], "t0": hit[2], "t1": hit[3], "sorted": hit[4]}

    def merge(self, chunks, merger_cls, concat_cache: dict):
        """chunks: list of (info dict from put(), file name). Returns (tpath, vpath, conflicts, segments).

        Fast path (the usual case - one file per day/month): chunks are sorted and do not overlap, so the files
        are simply concatenated on disk. Otherwise only this one curve is loaded into memory and merged like
        in memory mode."""
        chunks = sorted((c for c in chunks if c[0]["n"]), key=lambda c: c[0]["t0"])
        segments = [(c[0]["t0"], c[0]["t1"], c[1]) for c in chunks]
        if not chunks:
            tp, vp = self.work.new_file(".t"), self.work.new_file(".v")
            open(tp, "wb").close(); open(vp, "wb").close()
            return tp, vp, 0, segments
        simple = all(c[0]["sorted"] for c in chunks) and all(
            chunks[k][0]["t1"] < chunks[k + 1][0]["t0"] for k in range(len(chunks) - 1))
        if simple:
            if len(chunks) == 1:
                return chunks[0][0]["t"], chunks[0][0]["v"], 0, segments
            tkey = tuple(c[0]["t"] for c in chunks)
            tp = concat_cache.get(tkey)
            if tp is None:
                tp = self.work.new_file(".t")
                _concat([c[0]["t"] for c in chunks], tp)
                concat_cache[tkey] = tp
            vp = self.work.new_file(".v")
            _concat([c[0]["v"] for c in chunks], vp)
            return tp, vp, 0, segments
        mem = [(read_array(c[0]["t"]), read_array(c[0]["v"]), c[1]) for c in chunks]
        t, v, conflicts, segs = merger_cls().merge(mem)
        tp, vp = self.work.new_file(".t"), self.work.new_file(".v")
        write_array(tp, t)
        write_array(vp, v)
        return tp, vp, conflicts, segs


def _concat(paths, out):
    with open(out, "wb") as dst:
        for p in paths:
            with open(p, "rb") as src:
                shutil.copyfileobj(src, dst, 1 << 22)


def median_dt(t) -> float | None:
    n = len(t)
    if n < 2:
        return None
    step = max(1, n // 20000)
    diffs = sorted(d for d in (t[i + 1] - t[i] for i in range(0, n - 1, step)) if d > 0)
    return diffs[len(diffs) // 2] if diffs else None


def now() -> float:
    return time.time()
