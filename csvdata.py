# SPDX-License-Identifier: MIT
"""
csvdata.py - SeriesTrace: reading and merging time series from CSV files.

Python standard library only.

Supported formats
-----------------
1. "Wide" format (default):
       Zeitstempel;Kurve A;Kurve B;...
       01.12.2026 08:00:00;12,5;3,1;...
   - time stamp in one column or split into date + time (two columns)
   - optional unit row directly below the header row
2. "Long" format (one row per name/time stamp/value):
       VarName;TimeString;VarValue;Validity;Time_ms

Time stamps are treated as "naive" local time and stored internally as
milliseconds since 01.01.1970 (no time zone, no daylight-saving switch).
This avoids shifts caused by daylight saving time.

Curves with the same name from several files are merged into one curve
(sorted by time; duplicate time stamps: the last value wins).
"""

from __future__ import annotations

import bisect
import csv
import fnmatch
import hashlib
import json
import datetime as _dt
import io
import itertools
import os
import re
import statistics
import sys
from array import array

from texts import t

EPOCH_ORD = _dt.date(1970, 1, 1).toordinal()
DAY_MS = 86_400_000

_TIME_PART = r"(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,6}))?)?)?"
_RE_DMY = re.compile(r"(\d{1,2})\.(\d{1,2})\.(\d{2,4})" + _TIME_PART)
_RE_YMD = re.compile(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})" + _TIME_PART + r"\s*(?:Z|[+-]\d{2}:?\d{2})?")
_RE_SLASH = re.compile(r"(\d{1,2})/(\d{1,2})/(\d{2,4})" + _TIME_PART + r"\s*([AaPp][Mm])?")
_RE_TIME_ONLY = re.compile(r"\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d{1,6})?)?")
_RE_NUMBER = re.compile(r"[-+]?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?")

_BOOL = {"true": 1.0, "false": 0.0, "wahr": 1.0, "falsch": 0.0,
         "ein": 1.0, "aus": 0.0, "on": 1.0, "off": 0.0}


class TimeParser:
    """Fast time stamp parser (regex + cache for the date parts)."""

    def __init__(self, mode: str = "auto") -> None:
        self._days: dict = {}
        self._dates: dict = {}             # date text (e.g. "01.07.2026") -> ms; calculated only once per day
        self._fast_dmy = mode in ("auto", "dmy", "noepoch")
        self._fast_ymd = mode in ("auto", "ymd", "noepoch")
        fixed = {"dmy": [self._dmy], "ymd": [self._ymd], "mdy": [self._mdy], "dmy_slash": [self._slash],
                 "epoch": [self._epoch], "noepoch": [self._dmy, self._ymd, self._slash]}
        self._order = fixed.get(mode) or [self._dmy, self._ymd, self._slash, self._epoch]

    def _day(self, y: int, m: int, d: int) -> int:
        key = (y, m, d)
        v = self._days.get(key)
        if v is None:
            if y < 100:
                y += 2000
            v = (_dt.date(y, m, d).toordinal() - EPOCH_ORD) * DAY_MS
            self._days[key] = v
        return v

    @staticmethod
    def _clock(h, mi, s, f) -> int:
        ms = 0
        if h is not None:
            ms = int(h) * 3_600_000 + int(mi) * 60_000
            if s is not None:
                ms += int(s) * 1000
            if f:
                ms += int((f + "000")[:3])
        return ms

    def _dmy(self, s):
        m = _RE_DMY.fullmatch(s)
        if not m:
            return None
        d, mo, y, h, mi, se, f = m.groups()
        return self._day(int(y), int(mo), int(d)) + self._clock(h, mi, se, f)

    def _ymd(self, s):
        m = _RE_YMD.fullmatch(s)
        if not m:
            return None
        y, mo, d, h, mi, se, f = m.groups()
        return self._day(int(y), int(mo), int(d)) + self._clock(h, mi, se, f)

    def _slash(self, s):
        m = _RE_SLASH.fullmatch(s)
        if not m:
            return None
        a, b, y, h, mi, se, f, ampm = m.groups()
        a, b = int(a), int(b)
        # with AM/PM (English format) -> month/day, otherwise day/month
        if ampm or b > 12:
            mo, d = a, b
        else:
            d, mo = a, b
        if h is not None and ampm:
            hh = int(h) % 12 + (12 if ampm.lower() == "pm" else 0)
            h = str(hh)
        return self._day(int(y), mo, d) + self._clock(h, mi, se, f)

    def _mdy(self, s):
        m = _RE_SLASH.fullmatch(s)
        if not m:
            return None
        a, b, y, h, mi, se, f, ampm = m.groups()
        if h is not None and ampm:
            h = str(int(h) % 12 + (12 if ampm.lower() == "pm" else 0))
        return self._day(int(y), int(a), int(b)) + self._clock(h, mi, se, f)

    @staticmethod
    def _epoch(s):
        try:
            x = float(s)
        except ValueError:
            return None
        if x > 1e11:      # milliseconds
            return x
        if x > 1e8:       # seconds
            return x * 1000.0
        return None

    def _fast(self, s: str):
        """Fast path for the most common fixed formats "DD.MM.YYYY hh:mm:ss[,fff]" and "YYYY-MM-DD hh:mm:ss[.fff]":
        read date and time directly at fixed positions instead of using a pattern. Anything else -> None (normal path)."""
        n = len(s)
        if n < 19 or s[13] != ":" or s[16] != ":" or (s[10] != " " and s[10] != "T"):
            return None
        if s[2] == "." and s[5] == "." and self._fast_dmy:
            key = s[:10]
            day = self._dates.get(key)
            if day is None:
                day = self._dates[key] = self._day(int(s[6:10]), int(s[3:5]), int(s[0:2]))
        elif s[4] == "-" and s[7] == "-" and self._fast_ymd:
            key = s[:10]
            day = self._dates.get(key)
            if day is None:
                day = self._dates[key] = self._day(int(s[0:4]), int(s[5:7]), int(s[8:10]))
        else:
            return None
        ms = day + int(s[11:13]) * 3_600_000 + int(s[14:16]) * 60_000 + int(s[17:19]) * 1000
        if n > 19:
            f = s[20:]
            if (s[19] != "." and s[19] != ",") or not f.isdigit() or len(f) > 6:
                return None
            ms += int((f + "000")[:3])
        return ms

    def parse(self, s: str):
        s = s.strip()
        if not s:
            return None
        if len(s) >= 19:
            try:
                v = self._fast(s)
            except ValueError:          # e.g. letters at digit positions or an invalid date
                v = None
            if v is not None:
                return float(v)
        order = self._order
        for i, fn in enumerate(order):
            try:
                v = fn(s)
            except ValueError:      # invalid date (e.g. 31.02.)
                v = None
            if v is not None:
                if i:               # move the successful parser to the front
                    order.insert(0, order.pop(i))
                return float(v)
        return None


def _decode(raw: bytes, codec: str = "") -> str:
    codec = codec or detect_encoding(raw)[0]
    return raw.decode(codec, errors="replace")


def _sniff_delimiter(header_line: str) -> str:
    counts = {d: header_line.count(d) for d in (";", "\t", ",", "|")}
    best = max(counts, key=counts.get)
    return best if counts[best] > 0 else ";"


def _make_number_parser(decimal_comma: bool):
    # float() understands "NaN", "inf", "-Infinity" etc., but they are not measured values -> treat as missing
    def parse(s: str):
        s = s.strip()
        if not s:
            return None
        try:
            x = float(s.replace(",", ".") if decimal_comma and "." not in s else s)
            return x if x - x == 0 else None
        except ValueError:
            pass
        try:
            x = float(s.replace(".", "").replace(",", ".")) if decimal_comma else float(s.replace(",", ""))
            return x if x - x == 0 else None
        except ValueError:
            pass
        return _BOOL.get(s.lower())
    return parse


def _clean_name(s: str) -> str:
    return s.strip().strip('"').strip()


class ParsedFile:
    def __init__(self, path: str):
        self.path = path
        self.curves: dict = {}     # name -> (array t, array v)
        self.units: dict = {}
        self.rows = 0
        self.skipped = 0
        self.groups = 1
        self.encoding = ""
        self.fmt = ""
        self.error = None
        self.note = ""             # e.g. "read in parallel (4 processes)"


DEFAULT_OPTIONS = {"delimiter": "auto", "decimal": "auto", "timeformat": "auto", "skip": 0, "timecols": "auto",
                   "names": "auto", "encoding": "auto"}

# generic column names that say nothing about the measured quantity (e.g. "Datum,Uhrzeit,Wert").
# If the file holds only such a value column, the file name is used as the curve name.
GENERIC_NAMES = {"wert", "werte", "value", "values", "val", "messwert", "data", "daten", "y", "v", "x",
                 "mittelwert", "average", "avg", "reading"}
_RE_NAME_DATE = re.compile(r"[\s._-]*(?:\d{4}[-_.]?\d{2}(?:[-_.]?\d{2})?|\d{2}[-_.]\d{2}[-_.]\d{4})$")


def name_from_file(path: str) -> str:
    """Curve name from the file name: remove the extension and an appended date (e.g. 'Temperatur.202611.csv')."""
    stem = os.path.basename(path)
    if stem.lower().endswith(".csv"):
        stem = stem[:-4]
    prev = None
    while prev != stem:                    # remove several date suffixes one after another
        prev = stem
        stem = _RE_NAME_DATE.sub("", stem).strip()
    return stem or os.path.basename(path)


class LoadCancelled(BaseException):
    """Loading cancelled by the user (BaseException so that the per-file error handling does not catch it)."""


def parse_file(path: str, options: dict | None = None, progress=None, max_rows: int = 0, par=None,
               sink=None) -> ParsedFile:
    """Like _parse_file, but a broken file only yields an error message instead of aborting.
    par: optional parallel.ParallelReader - large files are then read on several cores.
    sink: work-file mode - called with {name: (t, v)} for every block of rows; it stores the block and returns
          {name: info}. pf.curves then maps each name to a list of these infos, so memory stays bounded even
          for a single very large file."""
    try:
        return _parse_file(path, options, progress, max_rows, par, sink)
    except Exception as exc:                       # noqa: BLE001 - protect every file separately
        pf = ParsedFile(path)
        pf.error = t("srv.fileUnreadable", msg=exc)
        return pf


def count_lines(path: str) -> int:
    """Count lines (very fast, binary in blocks) - basis for the progress indicator."""
    n_lf = n_cr = 0
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1 << 22)
            if not chunk:
                break
            n_lf += chunk.count(b"\n")
            n_cr += chunk.count(b"\r")
    return max(n_lf, n_cr if n_lf == 0 else 0, 1)


# selectable encodings: option -> (Python codec, display)
ENCODINGS = {
    "utf-8": ("utf-8-sig", "UTF-8"),
    "utf-16": ("utf-16", "UTF-16"),
    "utf-16-le": ("utf-16-le", "UTF-16 LE"),
    "utf-16-be": ("utf-16-be", "UTF-16 BE"),
    "cp1252": ("cp1252", "srv.enc.cp1252"),
    "iso-8859-15": ("iso8859-15", "ISO-8859-15 (Latin-9)"),
    "iso-8859-1": ("latin-1", "ISO-8859-1 (Latin-1)"),
    "cp850": ("cp850", "DOS/OEM 850"),
    "cp1250": ("cp1250", "srv.enc.cp1250"),
}
_UMLAUT_1252 = b"\xe4\xf6\xfc\xc4\xd6\xdc\xdf"      # äöüÄÖÜß in Windows-1252 / ISO-8859
_UMLAUT_850 = b"\x84\x94\x81\x8e\x99\x9a\xe1"       # äöüÄÖÜß in DOS 850


def detect_encoding(head: bytes) -> tuple:
    """Determine the encoding from the first bytes -> (Python codec, display)."""
    if head.startswith(b"\xff\xfe\x00\x00"):
        return "utf-32", t("srv.enc.utf32le")
    if head.startswith(b"\x00\x00\xfe\xff"):
        return "utf-32", t("srv.enc.utf32be")
    if head.startswith(b"\xef\xbb\xbf"):
        return "utf-8-sig", t("srv.enc.utf8bom")
    if head.startswith(b"\xff\xfe"):
        return "utf-16", t("srv.enc.utf16le")
    if head.startswith(b"\xfe\xff"):
        return "utf-16", t("srv.enc.utf16be")
    sample = head[:4000]
    if len(sample) >= 4:
        odd, even = sample[1::2].count(0), sample[0::2].count(0)
        if odd > len(sample) * 0.3 and even < len(sample) * 0.05:
            return "utf-16-le", t("srv.enc.utf16leNoBom")
        if even > len(sample) * 0.3 and odd < len(sample) * 0.05:
            return "utf-16-be", t("srv.enc.utf16beNoBom")
    try:
        head.decode("utf-8")
        ok = True
    except UnicodeDecodeError as exc:
        ok = exc.start > len(head) - 4         # only cut off at the end of the block
    if ok:
        return ("utf-8-sig", "ASCII") if head.isascii() else ("utf-8-sig", "UTF-8")
    # 8-bit encoding: tell Windows-1252 and DOS 850 apart by German umlauts
    s1252 = sum(head.count(bytes([c])) for c in _UMLAUT_1252)
    s850 = sum(head.count(bytes([c])) for c in _UMLAUT_850)
    if s850 > s1252:
        return "cp850", t("srv.enc.cp850guess")
    return "cp1252", "Windows-1252"


def _file_encoding(path: str, forced: str = "auto") -> tuple:
    if forced and forced != "auto" and forced in ENCODINGS:
        codec, label = ENCODINGS[forced]
        return codec, t(label) + t("srv.enc.forcedSuffix")      # t() leaves plain labels unchanged
    with open(path, "rb") as fh:
        return detect_encoding(fh.read(1 << 20))


def _parse_file(path: str, options: dict | None = None, progress=None, max_rows: int = 0, par=None,
                sink=None) -> ParsedFile:
    """Read a file line by line (also very large files, low memory use).
    options override the automatic detection (see DEFAULT_OPTIONS).
    progress(share 0..1) reports the progress based on the lines read so far.
    max_rows > 0 reads only the beginning (for the preview)."""
    opt = {**DEFAULT_OPTIONS, **(options or {})}
    enc, label = _file_encoding(path, opt.get("encoding"))
    try:
        pf = _parse_stream(path, enc, options, progress, max_rows, par, sink)
    except UnicodeDecodeError:
        if enc.startswith(("utf-16", "utf-32")) or opt.get("encoding") not in (None, "", "auto"):
            raise
        # UTF-8 was only valid at the start of the file -> read as Windows-1252 (can represent every byte)
        enc, label = "cp1252", t("srv.enc.utf8invalid")
        pf = _parse_stream(path, enc, options, progress, max_rows, par, sink)
    pf.encoding = label
    return pf


def _parse_stream(path, enc, options, progress, max_rows, par=None, sink=None):
    opt = {**DEFAULT_OPTIONS, **(options or {})}
    pf = ParsedFile(path)
    total = count_lines(path) if progress else 0
    # newline=None: all line endings (\r\n, \r, \n, mixed) are handled alike
    with open(path, "r", encoding=enc, errors="strict", newline=None) as fh:
        for _ in range(max(0, int(opt.get("skip") or 0))):
            fh.readline()
        head = []
        for line in fh:
            head.append(line)
            if line.strip():
                break
        if not head or not head[-1].strip():
            pf.error = t("srv.fileEmpty")
            return pf
        d = opt.get("delimiter")
        delim = {"tab": "\t", "\\t": "\t"}.get(d, d) if d and d != "auto" else _sniff_delimiter(head[-1])
        reader = csv.reader(itertools.chain(head, fh), delimiter=delim)
        rows = (r for r in reader if (r and r[0].strip()) or any(c.strip() for c in r))
        if max_rows:
            rows = itertools.islice(rows, max_rows + 1)
        first = next(rows, None)
        sample = list(itertools.islice(rows, 300))
        if first is None or not sample:
            pf.error = t("srv.noDataRows")
            return pf

        header = [_clean_name(h) for h in first]
        has_header = True
        # no header row? (the first row already starts with a time stamp)
        probe = TimeParser(opt.get("timeformat") or "auto")
        if probe.parse(header[0]) is not None or (len(header) > 1 and probe.parse(header[0] + " " + header[1]) is not None):
            sample.insert(0, first)
            header = [t("srv.column", n=i + 1) for i in range(len(first))]
            has_header = False

        decimal_comma = False
        if opt.get("decimal") in (",", "."):
            decimal_comma = opt["decimal"] == ","
        elif delim != ",":
            decimal_comma = any(_RE_NUMBER.fullmatch(c.strip()) and "," in c for r in sample for c in r)
        num = _make_number_parser(decimal_comma)
        tp = TimeParser(opt.get("timeformat") or "auto")
        report = (lambda k: progress(min(1.0, k / total))) if progress else None

        lower = [h.lower() for h in header]
        if "varname" in lower and "varvalue" in lower and "timestring" in lower:
            _parse_long(pf, itertools.chain(sample, rows), lower, tp, num, report)
            pf.fmt = t("srv.fmt.long", delim=delim)
            return pf

        parallel = None
        if par is not None and not max_rows:
            def parallel(st, block_sink=None):
                return par.read_wide(path, enc, st, delim=delim, decimal_comma=decimal_comma,
                                     timeformat=opt.get("timeformat") or "auto",
                                     skip=max(0, int(opt.get("skip") or 0)), has_header=has_header,
                                     progress=progress, total=total, sink=block_sink)
        _parse_wide(pf, header, sample, rows, tp, num, opt.get("timecols") or "auto", report,
                    opt.get("timeformat") or "auto", parallel, sink)
        if par is not None and par.note and not max_rows:
            pf.note = par.note
            par.note = ""
    renamed = _apply_names(pf, path, opt.get("names") or "auto")
    fmt_args = {"delim": "Tab" if delim == chr(9) else delim, "dec": "," if decimal_comma else "."}
    pf.fmt = t("srv.fmt.wideGroups", n=pf.groups, **fmt_args) if pf.groups > 1 else t("srv.fmt.wide", **fmt_args)
    if renamed:
        pf.fmt += t("srv.fmt.nameFromFile")
    if pf.note:
        pf.fmt += " · " + pf.note
    return pf


def _apply_names(pf, path, mode):
    """Build curve names from the file name if the column names say nothing (or if configured so)."""
    if mode == "header" or not pf.curves:
        return False
    names = list(pf.curves)
    col = t("srv.column", n="").strip().lower()       # default name of a column without header ("Spalte 3")
    generic = [n for n in names if n.lower() in GENERIC_NAMES or n.lower().startswith(col + " ")]
    if mode == "auto" and len(generic) != len(names):
        return False
    base = name_from_file(path)
    new = {}
    for n in names:
        key = base if len(names) == 1 else f"{base} – {n}"
        new[key] = pf.curves[n]
        if n in pf.units:
            pf.units[key] = pf.units.pop(n)
    pf.curves = new
    return True


def _parse_long(pf, data, lower, tp, num, progress=None):
    i_name, i_time, i_val = lower.index("varname"), lower.index("timestring"), lower.index("varvalue")
    buf: dict = {}
    need = max(i_name, i_time, i_val)
    for k, r in enumerate(data):
        if progress and k % 20000 == 0:
            progress(k)
        if len(r) <= need:
            pf.skipped += 1
            continue
        name = _clean_name(r[i_name])
        if not name or name.startswith("$"):
            continue
        t = tp.parse(r[i_time])
        v = num(r[i_val])
        if t is None or v is None:
            pf.skipped += 1
            continue
        tv = buf.get(name)
        if tv is None:
            tv = buf[name] = (array("d"), array("d"))
        tv[0].append(t)
        tv[1].append(v)
        pf.rows += 1
    pf.curves = buf


_RE_DATE_ONLY = re.compile(r"\d{1,4}[./-]\d{1,2}[./-]\d{1,4}")


def _is_date_only(cell: str) -> bool:
    return bool(_RE_DATE_ONLY.fullmatch(cell))


def _detect_time_groups(header, data, mode="auto", timeformat="auto"):
    """Detect time columns by their CONTENT (not by the column name).

    Result: list of groups, per group 1 column (time stamp) or 2 columns (date + time).
    Supports e.g.:  Zeit;A;B;C   ·   Zeit;A;Zeit;B   ·   Datum;Uhrzeit;A;B   ·   Zeit;A;B;Zeit;C;D
    """
    if mode == "1":
        return [(0,)]
    if mode == "2":
        return [(0, 1)]
    width = max([len(header)] + [len(r) for r in data[:60]])
    sample = data[:60]
    tp = TimeParser(timeformat if timeformat != "auto" else "noepoch")

    def cells(c):
        return [r[c].strip() for r in sample if len(r) > c and r[c].strip()]

    def time_share(c, parser):
        cs = cells(c)
        if not cs:
            return 0.0, cs
        hits = sum(1 for x in cs if parser.parse(x) is not None)
        return hits / len(cs), cs

    groups, c = [], 0
    while c < width:
        share, cs = time_share(c, tp)
        if share >= 0.6:
            nxt = cells(c + 1) if c + 1 < width else []
            if cs and all(_is_date_only(x) for x in cs) and nxt and \
                    sum(1 for x in nxt if _RE_TIME_ONLY.fullmatch(x)) >= 0.6 * len(nxt):
                groups.append((c, c + 1))          # date and time in two columns
                c += 2
                continue
            groups.append((c,))
        c += 1
    if not groups and timeformat == "auto":
        share, _cs = time_share(0, TimeParser("epoch"))   # assume Unix time only in the first column
        if share >= 0.6:
            groups = [(0,)]
    return groups


def _wide_setup(header, sample, timecols="auto", timeformat="auto"):
    """Determine the column layout: time column groups, value columns, their time column and unique names."""
    groups = _detect_time_groups(header, sample, timecols, timeformat)
    if not groups:
        return None
    tset = {c for g in groups for c in g}
    width = max([len(header)] + [len(r) for r in sample[:60]])
    vcols = [i for i in range(width) if i not in tset]
    # every value column belongs to the nearest time column to its left (otherwise to the first one)
    owners = []
    for i in vcols:
        left = [k for k, g in enumerate(groups) if g[0] < i]
        owners.append(left[-1] if left else 0)
    # names: full column text, make duplicate names unique
    names, seen = [], {}
    for i in vcols:
        n = (header[i] if i < len(header) else "") or t("srv.column", n=i + 1)
        if n in seen:
            seen[n] += 1
            n = f"{n} ({seen[n]})"
        else:
            seen[n] = 1
        names.append(n)
    return {"groups": groups, "vcols": vcols, "owners": owners, "names": names}


def _wide_rows(rows, st, tp, num, progress=None, first_ok=False):
    """Process data rows -> (gt, own, vs, units, rows, skipped).

    Saving memory: all curves of one time column share ONE time axis (gt) as long as they have no gaps.
    Only when a value of a curve is missing does it get a time axis of its own (own)."""
    groups = st["groups"]
    gt = [array("d") for _ in groups]
    own = [None] * len(st["vcols"])
    vs = [array("d") for _ in st["vcols"]]
    units = None
    nrows = skipped = 0
    plan = [(j, i, gi, vs[j]) for j, (i, gi) in enumerate(zip(st["vcols"], st["owners"]))]
    for k, r in enumerate(rows):
        if progress and k % 20000 == 0:
            progress(k)
        n = len(r)
        times = []
        last_s = last_t = None
        for g in groups:
            if g[-1] >= n:
                times.append(None)
                continue
            ts = r[g[0]].strip() + " " + r[g[1]].strip() if len(g) == 2 else r[g[0]]
            if ts != last_s:                    # several time columns with the same text: convert only once
                last_s, last_t = ts, tp.parse(ts)
            times.append(last_t)
        if all(t is None for t in times):
            if not first_ok and units is None:
                units = r          # possible unit row
            else:
                skipped += 1
            continue
        first_ok = True
        nrows += 1
        for gi, t in enumerate(times):
            if t is not None:
                gt[gi].append(t)
        for j, i, gi, va in plan:
            t = times[gi]
            if t is None:
                continue
            v = num(r[i]) if i < n else None
            ta = own[j]
            if v is not None:
                if ta is not None:
                    ta.append(t)
                va.append(v)
            elif ta is None:
                own[j] = gt[gi][:len(va)]          # from here on an own time axis (copy up to the gap)
    return gt, own, vs, units, nrows, skipped


def _parse_wide_parallel_blocks(pf, st, num, parallel, sink) -> bool:
    """Work-file mode on several cores: every block read by a helper process goes to the sink right away.
    Returns False if parallel reading is not possible (then the caller reads on one core)."""
    collected, units = {}, [None]
    rows = skipped = 0

    def take(res):
        nonlocal rows, skipped
        if units[0] is None and res[3] is not None:
            units[0] = res[3]
        part = ParsedFile(pf.path)
        _wide_finish(part, st, res[:3] + (units[0],) + res[4:], num)
        rows += part.rows
        skipped += part.skipped
        for name, unit in part.units.items():
            pf.units.setdefault(name, unit)
        if part.curves:
            for name, info in sink(part.curves).items():
                collected.setdefault(name, []).append(info)

    if not parallel(st, take):
        pf.units.clear()                               # discard partial results; blocks already written are
        return False                                   # simply left unused in the work directory
    pf.rows += rows
    pf.skipped += skipped
    pf.curves = collected
    pf.groups = len(st["groups"])
    return True


def _parse_wide_blocks(pf, st, rows, tp, num, progress, sink):
    """Work-file mode: read the rows in blocks and hand every block to the sink right away."""
    done, units, first_ok = 0, None, False
    collected = {}
    while True:
        count = [0]

        def block(it=rows, c=count):
            for row in itertools.islice(it, SINK_ROWS):
                c[0] += 1
                yield row
        report = (lambda k, base=done: progress(base + k)) if progress else None
        res = _wide_rows(block(), st, tp, num, report, first_ok)
        if units is None and res[3] is not None:
            units = res[3]
        part = ParsedFile(pf.path)
        _wide_finish(part, st, res[:3] + (units,) + res[4:], num)
        pf.rows += part.rows
        pf.skipped += part.skipped
        for name, unit in part.units.items():
            pf.units.setdefault(name, unit)
        if part.curves:
            for name, info in sink(part.curves).items():
                collected.setdefault(name, []).append(info)
        done += count[0]
        first_ok = first_ok or res[4] > 0
        if count[0] < SINK_ROWS:
            break
    pf.curves = collected
    pf.groups = len(st["groups"])


def _wide_finish(pf, st, res, num):
    gt, own, vs, units, nrows, skipped = res
    pf.rows += nrows
    pf.skipped += skipped
    for k, (i, gi, name) in enumerate(zip(st["vcols"], st["owners"], st["names"])):
        if len(vs[k]):
            pf.curves[name] = (own[k] if own[k] is not None else gt[gi], vs[k])
            if units is not None and i < len(units):
                u = _clean_name(units[i])
                if u and num(u) is None:
                    pf.units[name] = u
    pf.groups = len(st["groups"])


SINK_ROWS = 2_000_000      # work-file mode: rows per block handed to the sink (bounds the memory while reading)


def _parse_wide(pf, header, sample, rest, tp, num, timecols="auto", progress=None, timeformat="auto", parallel=None,
                sink=None):
    st = _wide_setup(header, sample, timecols, timeformat)
    if not st:
        pf.error = t("srv.noTimeColumn")
        return
    if sink is not None:
        if parallel and _parse_wide_parallel_blocks(pf, st, num, parallel, sink):
            return                                     # read on several cores, block by block
        _parse_wide_blocks(pf, st, itertools.chain(sample, rest), tp, num, progress, sink)
        return
    res = parallel(st) if parallel else None          # None = parallel reading not possible -> as before
    if res is None:
        res = _wide_rows(itertools.chain(sample, rest), st, tp, num, progress)
    _wide_finish(pf, st, res, num)


class Curve:
    __slots__ = ("id", "name", "unit", "t", "v", "files", "dt", "conflicts", "tkey", "segments")

    def meta(self) -> dict:
        n = len(self.t)
        return {
            "id": self.id, "name": self.name, "unit": self.unit, "n": n,
            "tmin": self.t[0] if n else None, "tmax": self.t[-1] if n else None,
            "vmin": min(self.v) if n else None, "vmax": max(self.v) if n else None,
            "dt": self.dt, "files": self.files, "conflicts": self.conflicts,
            "tkey": self.tkey,             # same key = common time axis
            "segments": self.segments,     # [t_from, t_to, index in files] per file - for the source shown at the ruler
        }

    def to_bytes(self, part: str = "tv", start: int = 0) -> bytes:
        """Binary format: uint32 n, 4 padding bytes, then (depending on part) n x float64 time and/or value
        (little endian). start > 0: only values from this index on (live mode fetches the new tail)."""
        start = max(0, min(start, len(self.t)))
        arrs = [a[start:] if start else a for p, a in (("t", self.t), ("v", self.v)) if p in part]
        if sys.byteorder != "little":
            arrs = [array("d", a) for a in arrs]
            for a in arrs:
                a.byteswap()
        n = len(self.t) - start
        return n.to_bytes(4, "little") + b"\0\0\0\0" + b"".join(a.tobytes() for a in arrs)


class _Merger:
    """Merges the chunks of one curve from several files.

    Saving memory/time: curves from the same time columns (the same time objects, e.g. Zeit;A;B;C in
    every daily file) are sorted and joined only ONCE; all of them get the same time axis.
    Duplicate time stamps: the value from the file sorted later wins.
    """

    def __init__(self):
        self._plans = {}

    def _plan(self, tchunks):
        key = tuple(id(t) for t in tchunks)
        hit = self._plans.get(key)
        if hit:
            return hit
        if len(tchunks) == 1:
            t = tchunks[0]                       # only one file: no copy
        else:
            t = array("d")
            for x in tchunks:
                t.extend(x)
        prev, ordered, dup = float("-inf"), True, False
        for x in t:
            if x < prev:
                ordered = False
                break
            if x == prev:
                dup = True
            prev = x
        perm = keep = drops = None
        if not ordered:
            perm = sorted(range(len(t)), key=t.__getitem__)          # stable
            t = array("d", (t[i] for i in perm))
            dup = any(a == b for a, b in zip(t, t[1:]))
        if dup:
            last = len(t) - 1
            keep = array("q", (i for i in range(len(t)) if i == last or t[i] != t[i + 1]))
            drops = array("q", (i for i in range(last) if t[i] == t[i + 1]))
            t = array("d", (t[i] for i in keep))
        plan = (t, perm, keep, drops, tchunks)          # keep tchunks so that id() stays unique
        self._plans[key] = plan
        return plan

    def merge(self, chunks):
        """chunks: list (t, v, file name) -> (t, v, conflicts, segments[(t0, t1, file name)])"""
        chunks = sorted((c for c in chunks if len(c[0])), key=lambda c: c[0][0])
        segments = [(c[0][0], c[0][-1], c[2]) for c in chunks]
        t, perm, keep, drops, _ = self._plan([c[0] for c in chunks])
        if len(chunks) == 1:
            v = chunks[0][1]
        else:
            v = array("d")
            for c in chunks:
                v.extend(c[1])
        if perm is not None:
            v = array("d", (v[i] for i in perm))
        conflicts = 0
        if keep is not None:
            conflicts = sum(1 for i in drops if v[i] != v[i + 1])
            v = array("d", (v[i] for i in keep))
        return t, v, conflicts, segments


def _share_time_axes(curves) -> int:
    """Curves with identical time stamps share one time axis. Returns the number of axes."""
    canon = {}
    for c in curves:
        t = c.t
        key = (len(t), t[0], t[-1], hashlib.blake2b(memoryview(t), digest_size=16).digest())
        hit = canon.get(key)
        if hit is None:
            canon[key] = t
        elif hit is not t and hit == t:
            c.t = hit                            # release the duplicate, use the common axis
    return len(canon)


def _median_dt(t) -> float | None:
    n = len(t)
    if n < 2:
        return None
    step = max(1, n // 20000)
    diffs = [t[i + 1] - t[i] for i in range(0, n - 1, step)]
    diffs = [d for d in diffs if d > 0]
    return statistics.median(diffs) if diffs else None


class DataSource:
    """Interface for data sources. Further sources (e.g. a database) implement the same methods:
    load(...) -> dict with curve metadata, curves -> list of curve objects (t/v arrays)."""
    kind = "abstract"
    curves: list = []

    def load(self, *args, **kwargs) -> dict:  # pragma: no cover
        raise NotImplementedError


class CsvFolderSource(DataSource):
    kind = "csv-folder"

    def __init__(self) -> None:
        self._cache: dict = {}   # path -> (mtime, size, options, ParsedFile)
        self.curves: list = []
        self.folder = None
        self.files: list = []

    def list_files(self, folder: str, recursive: bool = False) -> list:
        folder = os.path.abspath(os.path.expanduser(folder))
        if not os.path.isdir(folder):
            raise FileNotFoundError(t("srv.folderNotFound", folder=folder))
        paths = []
        if recursive:
            for root, _dirs, files in os.walk(folder):
                paths += [os.path.join(root, f) for f in files if f.lower().endswith(".csv")]
        else:
            paths = [os.path.join(folder, f) for f in os.listdir(folder)
                     if f.lower().endswith(".csv") and os.path.isfile(os.path.join(folder, f))]
        paths.sort()
        return paths

    def load(self, folder: str, recursive: bool = False, options: dict | None = None,
             exclude: list | None = None, pattern: str = "", progress=None, cancel=None, workers: int = 1,
             storage: dict | None = None) -> dict:
        """progress(dict) reports progress: phase, pct (0..100), file, index, count.
        cancel() -> True aborts loading (LoadCancelled); the previous data stay unchanged.
        workers > 1: read large files on that many processor cores (see parallel.py)."""
        import parallel as _par
        restore = _par.lower_priority(thread_only=True)     # read with low priority
        par = _par.ParallelReader(workers) if workers and workers > 1 else None
        try:
            return self._load(folder, recursive, options, exclude, pattern, progress, cancel, par, storage or {})
        finally:
            if par is not None:
                par.close()
            restore()

    def _load(self, folder, recursive, options, exclude, pattern, progress, cancel, par, storage):
        import store as _store
        folder = os.path.abspath(os.path.expanduser(folder))
        paths = self.list_files(folder, recursive)
        excl = set(exclude or [])
        pats = [x.strip() for x in (pattern or "").split(";") if x.strip()]
        okey = json.dumps(options or {}, sort_keys=True)

        parsed, file_info = [], []
        seen = {}                                # path -> (mtime, size) of every read file (live mode)
        sizes = {}
        for p in paths:
            try:
                sizes[p] = os.path.getsize(p)
            except OSError:
                sizes[p] = 0
        total_bytes = sum(sizes.values()) or 1
        done_bytes = 0
        # Work file ("Arbeitsdatei") for large data sets: decided once per load from the total CSV size
        import parallel as _par
        use_disk, reason = _store.decide(total_bytes, storage.get("mode", "auto"), storage.get("limitGb", 1.0),
                                         storage.get("ramShare", 30.0), _par.available_memory())
        work = _store.WorkDir() if use_disk else None
        spill = _store.Spill(work) if use_disk else None
        prog = progress or (lambda _d: None)
        stop = cancel or (lambda: False)

        shown = [0.0]                                # progress only goes forward (several phases count it)

        def report(d):
            if stop():
                raise LoadCancelled()
            if "pct" in d:
                d = dict(d, pct=max(shown[0], d["pct"]))
                shown[0] = d["pct"]
            prog(d)

        def wanted(p):
            rel = os.path.relpath(p, folder)
            return not (rel in excl or (pats and not any(fnmatch.fnmatch(os.path.basename(p).lower(), x.lower())
                                                         for x in pats)))

        # Many smaller files: read several whole files at the same time (one per process). Large files are split
        # into blocks further below instead. Files still valid in the cache are not read again.
        pre = {}
        if par is not None:
            small = []
            for p in paths:
                if not wanted(p) or sizes.get(p, 0) >= _par.MIN_FILE_BYTES:
                    continue
                c = None if use_disk else self._cache.get(p)
                try:
                    st0 = os.stat(p)
                except OSError:
                    continue
                if c and c[0] == st0.st_mtime and c[1] == st0.st_size and c[2] == okey:
                    continue
                small.append(p)
            if len(small) >= 2:
                got = [0, 0]

                def done_one(p):
                    got[0] += 1
                    got[1] += sizes.get(p, 0)
                    report({"phase": "read", "pct": got[1] / total_bytes * 92, "file": os.path.relpath(p, folder),
                            "index": got[0], "count": len(paths)})
                try:
                    pre = par.parse_files(small, options, done_one, stop)
                except LoadCancelled:
                    par.close(kill=True)
                    if work:
                        work.close()
                    raise
                except Exception:                     # helper processes not available: read one after another
                    pre = {}
                if stop():
                    par.close(kill=True)
                    if work:
                        work.close()
                    raise LoadCancelled()
                multi_note = t("srv.par.files", n=par.workers)
        for idx, p in enumerate(paths):
            rel = os.path.relpath(p, folder)
            base_pct = done_bytes / total_bytes * 92
            report({"phase": "merge" if p in pre else "read", "pct": base_pct,   # read files of the parallel phase: taken over
                    "file": rel, "index": idx + 1, "count": len(paths)})
            done_bytes += sizes.get(p, 0)
            info = {"name": rel, "rows": 0, "skipped": 0, "curves": 0, "format": "", "error": None, "encoding": "",
                    "excluded": False, "size": 0}
            if rel in excl or (pats and not any(fnmatch.fnmatch(os.path.basename(p).lower(), x.lower()) for x in pats)):
                info["excluded"] = True
                info["format"] = t("srv.excluded") if rel in excl else t("srv.patternMismatch")
                file_info.append(info)
                continue
            try:
                st = os.stat(p)
            except OSError:
                continue
            c = None if use_disk else self._cache.get(p)
            if c and c[0] == st.st_mtime and c[1] == st.st_size and c[2] == okey:
                pf = c[3]
            elif p in pre:                              # read above together with other files
                pf = pre.pop(p)
                if pf.fmt and not pf.error:
                    pf.fmt = f"{pf.fmt} · {multi_note}"
                if use_disk and pf.curves:
                    spill.begin_file()
                    pf.curves = {name: [spill.put(tv[0], tv[1])] for name, tv in pf.curves.items()}
                else:
                    self._cache[p] = (st.st_mtime, st.st_size, okey, pf)
            else:
                span = sizes.get(p, 0) / total_bytes * 92
                def to_disk(curves):
                    # work-file mode: write a block of curves to the work directory and free the memory right away
                    spill.begin_file()
                    return {name: spill.put(tv[0], tv[1]) for name, tv in curves.items()}
                try:
                    pf = parse_file(p, options, (lambda f, b=base_pct, sp=span, r=rel, i=idx: report(
                        {"phase": "read", "pct": b + sp * f, "file": r, "index": i + 1, "count": len(paths)})),
                        par=par, sink=to_disk if use_disk else None)
                except LoadCancelled:
                    if work:
                        work.close()
                    raise
                if use_disk and pf.curves and not isinstance(next(iter(pf.curves.values())), list):
                    pf.curves = {name: [info] for name, info in to_disk(pf.curves).items()}   # e.g. long format
                if not use_disk:
                    self._cache[p] = (st.st_mtime, st.st_size, okey, pf)
            parsed.append(pf)
            seen[p] = (st.st_mtime, st.st_size)
            info.update({"rows": pf.rows, "skipped": pf.skipped, "curves": len(pf.curves), "encoding": pf.encoding,
                         "format": pf.fmt, "error": pf.error, "size": st.st_size})
            file_info.append(info)
        # remove files that no longer exist from the cache
        for p in list(self._cache):
            if p not in paths or use_disk:
                del self._cache[p]

        order, chunks, units, files = [], {}, {}, {}
        for pf in parsed:
            fname = os.path.relpath(pf.path, folder)
            for name, tv in pf.curves.items():
                if name not in chunks:
                    order.append(name)
                    chunks[name] = []
                    files[name] = []
                if use_disk:
                    chunks[name].extend((info, fname) for info in tv)          # one info per block of rows
                else:
                    chunks[name].append((tv[0], tv[1], fname))
                files[name].append(fname)
                if name in pf.units and name not in units:
                    units[name] = pf.units[name]

        report({"phase": "merge", "pct": 93, "file": "", "index": len(paths), "count": len(paths)})
        self._live = {"seen": seen, "options": options, "recursive": recursive, "excl": excl, "pats": pats,
                      "folder": folder}
        if use_disk:
            try:
                return self._finish_disk(folder, order, chunks, units, files, file_info, spill, work, stop,
                                         report, reason, len(paths))
            except BaseException:
                work.close()
                raise
        curves = []
        merger = _Merger()
        for i, name in enumerate(order):
            if stop():
                raise LoadCancelled()
            c = Curve()
            c.id, c.name, c.unit, c.files = i, name, units.get(name, ""), files[name]
            c.t, c.v, c.conflicts, segs = merger.merge(chunks[name])
            c.segments = [[a, b, c.files.index(f)] for a, b, f in segs]
            c.dt = _median_dt(c.t)
            curves.append(c)
        del merger
        self.axes = _share_time_axes(curves)
        for c in curves:
            c.tkey = str(id(c.t))
        self._replace(curves, None)
        self.folder, self.files = folder, file_info
        return {"folder": folder, "files": file_info, "curves": [c.meta() for c in curves], "axes": self.axes,
                "storage": "memory"}

    def _finish_disk(self, folder, order, chunks, units, files, file_info, spill, work, stop, report, reason, nfiles):
        """Merge the spilled chunks per curve and build the detail levels (work-file mode)."""
        import store as _store
        curves, concat_cache = [], {}
        for i, name in enumerate(order):
            if stop():
                raise LoadCancelled()
            report({"phase": "merge", "pct": 93 + 6 * i / max(1, len(order)), "file": name, "index": nfiles,
                    "count": nfiles})
            c = _store.DiskCurve()
            c.id, c.name, c.unit, c.files = i, name, units.get(name, ""), files[name]
            c.tpath, c.vpath, c.conflicts, segs = spill.merge(chunks[name], _Merger, concat_cache)
            c.segments = [[a, b, c.files.index(f)] for a, b, f in segs]
            c._t = _store.Mapped(c.tpath)
            c.dt = _store.median_dt(c._t.mv)
            c._t.close()
            c.open()
            c.tkey = c.tpath                      # curves concatenated from the same time files share an axis
            curves.append(c)
        self._replace(curves, work)
        self.axes = len({c.tkey for c in curves})
        self.folder, self.files = folder, file_info
        return {"folder": folder, "files": file_info, "curves": [c.meta() for c in curves], "axes": self.axes,
                "storage": "disk", "storageReason": reason, "workDir": work.path}

    def _replace(self, curves, work):
        """Install new curves; release the previous work directory (if any)."""
        old_work = getattr(self, "work", None)
        for c in self.curves:
            if hasattr(c, "close"):
                c.close()
        self.curves, self.work = curves, work
        if old_work is not None and old_work is not work:
            old_work.close()

    def close(self):
        """Program end: delete the work directory."""
        self._replace([], None)


def preview_file(path: str, options: dict | None = None, lines: int = 12) -> dict:
    """Raw lines + detection result for the import assistant."""
    with open(path, "rb") as fh:
        raw = fh.read(200_000)
    codec, _label = _file_encoding(path, (options or {}).get("encoding", "auto"))
    text = _decode(raw, codec).replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    pf = parse_file(path, options, max_rows=5000)
    sample = []
    for name, (t, v) in list(pf.curves.items())[:8]:
        sample.append({"name": name, "unit": pf.units.get(name, ""), "n": len(t),
                       "t": list(t[:5]), "v": list(v[:5])})
    return {"raw": text.splitlines()[:lines], "format": pf.fmt, "error": pf.error, "rows": pf.rows,
            "partial": pf.rows >= 5000, "encoding": pf.encoding,
            "skipped": pf.skipped, "curves": len(pf.curves), "sample": sample}


DataStore = CsvFolderSource   # backwards compatibility


# ------------------------------------------------------------------------------------------------ live mode
def _new_values(t, v, after):
    """Values of one parsed chunk with a time stamp later than `after` (chunks are usually sorted)."""
    n = len(t)
    if not n or t[n - 1] <= after:
        return array("d"), array("d")
    if all(t[i] <= t[i + 1] for i in range(max(0, n - 2000), n - 1)) and t[0] <= t[-1]:
        i = bisect.bisect_right(t, after)
        return array("d", t[i:]), array("d", v[i:])
    keep = [i for i in range(n) if t[i] > after]
    keep.sort(key=t.__getitem__)
    return array("d", (t[i] for i in keep)), array("d", (v[i] for i in keep))


def poll(source) -> dict:
    """Live mode: read files that grew or were added since the last load/poll and append their newer values.

    Only *appended* data is taken over (time stamps later than the current end of a curve) - this is how data
    loggers write. If a file shrank, was rewritten, or a new curve name appears, {"reload": True} is returned
    and the caller loads the folder again. Returns {"changed": [curve meta ...]} (empty list = nothing new).
    """
    st = getattr(source, "_live", None)
    if not st or not source.curves:
        return {"changed": []}
    folder = st["folder"]
    try:
        paths = source.list_files(folder, st["recursive"])
    except FileNotFoundError:
        return {"reload": True}
    todo = []
    for p in paths:
        rel = os.path.relpath(p, folder)
        if rel in st["excl"] or (st["pats"] and not any(
                fnmatch.fnmatch(os.path.basename(p).lower(), x.lower()) for x in st["pats"])):
            continue
        try:
            info = os.stat(p)
        except OSError:
            continue
        old = st["seen"].get(p)
        now = (info.st_mtime, info.st_size)
        if old == now:
            continue
        if old is not None and now[1] < old[1]:
            return {"reload": True}                      # file got shorter: rewritten, not appended
        todo.append((p, now))
    if not todo:
        return {"changed": []}
    by_name = {c.name: c for c in source.curves}
    pieces = {}                                          # curve name -> list of (t, v) with new values
    for p, now in todo:
        pf = parse_file(p, st["options"])
        if pf.error and not pf.curves:
            st["seen"][p] = now                          # unreadable (e.g. still being created) - try next time
            continue
        for name, (t, v) in pf.curves.items():
            c = by_name.get(name)
            if c is None:
                return {"reload": True}                  # a new curve appeared
            tmax = c.t[len(c.t) - 1] if len(c.t) else float("-inf")
            nt, nv = _new_values(t, v, tmax)
            if len(nt):
                pieces.setdefault(name, []).append((nt, nv))
        rel = os.path.relpath(p, folder)
        for c in source.curves:
            if name_in(pf, c.name) and rel not in c.files:
                c.files.append(rel)
        st["seen"][p] = now
        if not getattr(source, "work", None):
            source._cache.pop(p, None)                   # the cache would hold the old content
    if not pieces:
        return {"changed": []}
    # Combine pieces per curve (sorted by time, later file wins on equal stamps is not needed: all are > tmax)
    new = {}
    for name, parts in pieces.items():
        parts.sort(key=lambda tv: tv[0][0])
        t, v = array("d"), array("d")
        for a, b in parts:
            t.extend(a); v.extend(b)
        if any(t[i] >= t[i + 1] for i in range(len(t) - 1)):
            order = sorted(range(len(t)), key=t.__getitem__)
            t, v = array("d", (t[i] for i in order)), array("d", (v[i] for i in order))
        new[by_name[name].id] = (t, v)
    changed = _append(source, new)
    return {"changed": [c.meta() for c in changed]}


def name_in(pf, name) -> bool:
    return name in pf.curves


def _append(source, new: dict) -> list:
    """Append new values to curves (memory or work file).

    Curves may share one time axis (same array / same time file). The shared axis is extended once if every
    curve of the group got exactly the same new time stamps and no other curve uses that axis; otherwise the
    affected curves first get an axis of their own."""
    import shutil
    import store as _store
    disk = bool(getattr(source, "work", None))
    axis = (lambda c: c.tpath) if disk else (lambda c: id(c.t))
    curves = [c for c in source.curves if c.id in new]
    groups = {}
    for c in curves:
        groups.setdefault(axis(c), []).append(c)
    for key, group in groups.items():
        first_t = new[group[0].id][0]
        users = [c for c in source.curves if axis(c) == key]
        shared = len(users) == len(group) and all(new[c.id][0] == first_t for c in group)
        if shared:
            if disk:
                _store.write_array(group[0].tpath, first_t, "ab")
            else:
                group[0].t.extend(first_t)
        for c in group:
            t, v = new[c.id]
            if not shared:
                if disk:                                  # own copy of the time file, then append
                    own = source.work.new_file(".t")
                    shutil.copyfile(c.tpath, own)
                    c.tpath = own
                    _store.write_array(c.tpath, t, "ab")
                else:
                    c.t = array("d", c.t)
                    c.t.extend(t)
            if disk:
                _store.write_array(c.vpath, v, "ab")
                c.reopen()
            else:
                c.v.extend(v)
            c.tkey = c.tpath if disk else str(id(c.t))
            c.segments.append([t[0], t[-1], max(0, len(c.files) - 1)])
    return curves
