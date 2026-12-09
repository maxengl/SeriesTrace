# SPDX-License-Identifier: MIT
"""
csvdata.py - SeriesTrace: Einlesen und Zusammenführen von Zeitreihen aus CSV-Dateien.

Nur Python-Standardbibliothek.

Unterstützte Formate
--------------------
1. "Breites" Format (Standard):
       Zeitstempel;Kurve A;Kurve B;...
       01.12.2026 08:00:00;12,5;3,1;...
   - Zeitstempel in einer Spalte oder getrennt als Datum + Uhrzeit (zwei Spalten)
   - Optionale Einheitenzeile direkt unter der Kopfzeile
2. "Langes" Format (eine Zeile je Name/Zeitstempel/Wert):
       VarName;TimeString;VarValue;Validity;Time_ms

Zeitstempel werden als "naive" Ortszeit behandelt und intern als
Millisekunden seit 01.01.1970 (ohne Zeitzone, ohne Sommerzeitumstellung)
gespeichert. Dadurch gibt es keine Verschiebungen durch die Sommerzeit.

Kurven mit gleichem Namen aus mehreren Dateien werden zu einer Kurve
zusammengeführt (zeitlich sortiert, doppelte Zeitstempel: letzter Wert gilt).
"""

from __future__ import annotations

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
    """Schneller Zeitstempel-Parser (Regex + Cache für Datumsanteile)."""

    def __init__(self, mode: str = "auto") -> None:
        self._days: dict = {}
        self._dates: dict = {}             # Datumstext (z. B. "01.07.2026") -> ms; je Tag nur einmal rechnen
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
        # Mit AM/PM (englisches Format) -> Monat/Tag, sonst Tag/Monat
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
        if x > 1e11:      # Millisekunden
            return x
        if x > 1e8:       # Sekunden
            return x * 1000.0
        return None

    def _fast(self, s: str):
        """Schnellweg für die häufigsten festen Formate „TT.MM.JJJJ hh:mm:ss[,fff]“ und „JJJJ-MM-TT hh:mm:ss[.fff]“:
        Datum und Uhrzeit direkt an festen Stellen lesen statt per Suchmuster. Alles andere -> None (normaler Weg)."""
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
            except ValueError:          # z. B. Buchstaben an Zahlstellen oder ungültiges Datum
                v = None
            if v is not None:
                return float(v)
        order = self._order
        for i, fn in enumerate(order):
            try:
                v = fn(s)
            except ValueError:      # ungültiges Datum (z. B. 31.02.)
                v = None
            if v is not None:
                if i:               # erfolgreichen Parser nach vorne holen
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
    # "NaN", "inf", "-Infinity" o. Ä. versteht float() zwar, sie sind aber keine Messwerte -> als fehlend werten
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
        self.note = ""             # z. B. „parallel gelesen (4 Prozesse)“


DEFAULT_OPTIONS = {"delimiter": "auto", "decimal": "auto", "timeformat": "auto", "skip": 0, "timecols": "auto",
                   "names": "auto", "encoding": "auto"}

# Allgemeine Spaltennamen, die nichts über die Messgröße aussagen (z. B. "Datum,Uhrzeit,Wert").
# Steht nur so eine Wertespalte in der Datei, wird der Dateiname als Kurvenname verwendet.
GENERIC_NAMES = {"wert", "werte", "value", "values", "val", "messwert", "data", "daten", "y", "v", "x",
                 "mittelwert", "average", "avg", "reading"}
_RE_NAME_DATE = re.compile(r"[\s._-]*(?:\d{4}[-_.]?\d{2}(?:[-_.]?\d{2})?|\d{2}[-_.]\d{2}[-_.]\d{4})$")


def name_from_file(path: str) -> str:
    """Kurvenname aus Dateiname: Endung und angehängtes Datum entfernen (z. B. 'Temperatur.202611.csv')."""
    stem = os.path.basename(path)
    if stem.lower().endswith(".csv"):
        stem = stem[:-4]
    prev = None
    while prev != stem:                    # mehrere Datumsanhänge nacheinander entfernen
        prev = stem
        stem = _RE_NAME_DATE.sub("", stem).strip()
    return stem or os.path.basename(path)


class LoadCancelled(BaseException):
    """Laden vom Benutzer abgebrochen (BaseException, damit die Fehlerbehandlung je Datei sie nicht abfängt)."""


def parse_file(path: str, options: dict | None = None, progress=None, max_rows: int = 0, par=None) -> ParsedFile:
    """Wie _parse_file, aber eine fehlerhafte Datei liefert nur eine Fehlermeldung statt abzubrechen.
    par: optional parallel.ParallelReader – große Dateien werden dann auf mehreren Kernen gelesen."""
    try:
        return _parse_file(path, options, progress, max_rows, par)
    except Exception as exc:                       # noqa: BLE001 – jede Datei einzeln absichern
        pf = ParsedFile(path)
        pf.error = f"Datei nicht lesbar: {exc}"
        return pf


def count_lines(path: str) -> int:
    """Zeilen zählen (sehr schnell, binär in Blöcken) – Grundlage für die Fortschrittsanzeige."""
    n_lf = n_cr = 0
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1 << 22)
            if not chunk:
                break
            n_lf += chunk.count(b"\n")
            n_cr += chunk.count(b"\r")
    return max(n_lf, n_cr if n_lf == 0 else 0, 1)


# Wählbare Kodierungen: Option -> (Python-Codec, Anzeige)
ENCODINGS = {
    "utf-8": ("utf-8-sig", "UTF-8"),
    "utf-16": ("utf-16", "UTF-16"),
    "utf-16-le": ("utf-16-le", "UTF-16 LE"),
    "utf-16-be": ("utf-16-be", "UTF-16 BE"),
    "cp1252": ("cp1252", "Windows-1252 (Westeuropa)"),
    "iso-8859-15": ("iso8859-15", "ISO-8859-15 (Latin-9)"),
    "iso-8859-1": ("latin-1", "ISO-8859-1 (Latin-1)"),
    "cp850": ("cp850", "DOS/OEM 850"),
    "cp1250": ("cp1250", "Windows-1250 (Mitteleuropa)"),
}
_UMLAUT_1252 = b"\xe4\xf6\xfc\xc4\xd6\xdc\xdf"      # äöüÄÖÜß in Windows-1252 / ISO-8859
_UMLAUT_850 = b"\x84\x94\x81\x8e\x99\x9a\xe1"       # äöüÄÖÜß in DOS 850


def detect_encoding(head: bytes) -> tuple:
    """Kodierung aus den ersten Bytes bestimmen -> (Python-Codec, Anzeige)."""
    if head.startswith(b"\xff\xfe\x00\x00"):
        return "utf-32", "UTF-32 LE mit BOM"
    if head.startswith(b"\x00\x00\xfe\xff"):
        return "utf-32", "UTF-32 BE mit BOM"
    if head.startswith(b"\xef\xbb\xbf"):
        return "utf-8-sig", "UTF-8 mit BOM"
    if head.startswith(b"\xff\xfe"):
        return "utf-16", "UTF-16 LE mit BOM"
    if head.startswith(b"\xfe\xff"):
        return "utf-16", "UTF-16 BE mit BOM"
    sample = head[:4000]
    if len(sample) >= 4:
        odd, even = sample[1::2].count(0), sample[0::2].count(0)
        if odd > len(sample) * 0.3 and even < len(sample) * 0.05:
            return "utf-16-le", "UTF-16 LE ohne BOM"
        if even > len(sample) * 0.3 and odd < len(sample) * 0.05:
            return "utf-16-be", "UTF-16 BE ohne BOM"
    try:
        head.decode("utf-8")
        ok = True
    except UnicodeDecodeError as exc:
        ok = exc.start > len(head) - 4         # nur am Blockende abgeschnitten
    if ok:
        return ("utf-8-sig", "ASCII") if head.isascii() else ("utf-8-sig", "UTF-8")
    # 8-Bit-Kodierung: anhand deutscher Umlaute zwischen Windows-1252 und DOS 850 unterscheiden
    s1252 = sum(head.count(bytes([c])) for c in _UMLAUT_1252)
    s850 = sum(head.count(bytes([c])) for c in _UMLAUT_850)
    if s850 > s1252:
        return "cp850", "DOS/OEM 850 (vermutet)"
    return "cp1252", "Windows-1252"


def _file_encoding(path: str, forced: str = "auto") -> tuple:
    if forced and forced != "auto" and forced in ENCODINGS:
        codec, label = ENCODINGS[forced]
        return codec, label + " (eingestellt)"
    with open(path, "rb") as fh:
        return detect_encoding(fh.read(1 << 20))


def _parse_file(path: str, options: dict | None = None, progress=None, max_rows: int = 0, par=None) -> ParsedFile:
    """Datei zeilenweise einlesen (auch sehr große Dateien, geringer Speicherbedarf).
    options überschreiben die automatische Erkennung (siehe DEFAULT_OPTIONS).
    progress(anteil 0..1) meldet den Fortschritt anhand der bereits gelesenen Zeilen.
    max_rows > 0 liest nur den Anfang (für die Vorschau)."""
    opt = {**DEFAULT_OPTIONS, **(options or {})}
    enc, label = _file_encoding(path, opt.get("encoding"))
    try:
        pf = _parse_stream(path, enc, options, progress, max_rows, par)
    except UnicodeDecodeError:
        if enc.startswith(("utf-16", "utf-32")) or opt.get("encoding") not in (None, "", "auto"):
            raise
        # UTF-8 war nur am Dateianfang gültig -> als Windows-1252 lesen (kann jedes Byte darstellen)
        enc, label = "cp1252", "Windows-1252 (UTF-8 war ungültig)"
        pf = _parse_stream(path, enc, options, progress, max_rows, par)
    pf.encoding = label
    return pf


def _parse_stream(path, enc, options, progress, max_rows, par=None):
    opt = {**DEFAULT_OPTIONS, **(options or {})}
    pf = ParsedFile(path)
    total = count_lines(path) if progress else 0
    # newline=None: alle Zeilenenden (\r\n, \r, \n, gemischt) werden einheitlich behandelt
    with open(path, "r", encoding=enc, errors="strict", newline=None) as fh:
        for _ in range(max(0, int(opt.get("skip") or 0))):
            fh.readline()
        head = []
        for line in fh:
            head.append(line)
            if line.strip():
                break
        if not head or not head[-1].strip():
            pf.error = "Datei ist leer"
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
            pf.error = "Keine Datenzeilen gefunden"
            return pf

        header = [_clean_name(h) for h in first]
        has_header = True
        # Keine Kopfzeile? (erste Zeile beginnt schon mit einem Zeitstempel)
        probe = TimeParser(opt.get("timeformat") or "auto")
        if probe.parse(header[0]) is not None or (len(header) > 1 and probe.parse(header[0] + " " + header[1]) is not None):
            sample.insert(0, first)
            header = [f"Spalte {i + 1}" for i in range(len(first))]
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
            pf.fmt = f"Langformat (VarName/TimeString/VarValue), Trennzeichen '{delim}'"
            return pf

        parallel = None
        if par is not None and not max_rows:
            def parallel(st):
                return par.read_wide(path, enc, st, delim=delim, decimal_comma=decimal_comma,
                                     timeformat=opt.get("timeformat") or "auto",
                                     skip=max(0, int(opt.get("skip") or 0)), has_header=has_header,
                                     progress=progress, total=total)
        _parse_wide(pf, header, sample, rows, tp, num, opt.get("timecols") or "auto", report,
                    opt.get("timeformat") or "auto", parallel)
        if par is not None and par.note and not max_rows:
            pf.note = par.note
            par.note = ""
    renamed = _apply_names(pf, path, opt.get("names") or "auto")
    pf.fmt = f"Spaltenformat, Trennzeichen '{'Tab' if delim == chr(9) else delim}', " \
             f"Dezimal '{',' if decimal_comma else '.'}'"

    if pf.groups > 1:
        pf.fmt = pf.fmt.replace("Spaltenformat", f"Spaltenformat mit {pf.groups} Zeitspalten", 1)
    if renamed:
        pf.fmt += " · Kurvenname aus Dateiname"
    if pf.note:
        pf.fmt += " · " + pf.note
    return pf


def _apply_names(pf, path, mode):
    """Kurvennamen aus dem Dateinamen bilden, wenn die Spaltennamen nichts aussagen (oder es so eingestellt ist)."""
    if mode == "header" or not pf.curves:
        return False
    names = list(pf.curves)
    generic = [n for n in names if n.lower() in GENERIC_NAMES or n.lower().startswith("spalte ")]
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
    """Zeitspalten am INHALT erkennen (nicht am Spaltennamen).

    Ergebnis: Liste von Gruppen, je Gruppe 1 Spalte (Zeitstempel) oder 2 Spalten (Datum + Uhrzeit).
    Unterstützt u. a.:  Zeit;A;B;C   ·   Zeit;A;Zeit;B   ·   Datum;Uhrzeit;A;B   ·   Zeit;A;B;Zeit;C;D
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
                groups.append((c, c + 1))          # Datum und Uhrzeit in zwei Spalten
                c += 2
                continue
            groups.append((c,))
        c += 1
    if not groups and timeformat == "auto":
        share, _cs = time_share(0, TimeParser("epoch"))   # Unix-Zeit nur in der ersten Spalte annehmen
        if share >= 0.6:
            groups = [(0,)]
    return groups


def _wide_setup(header, sample, timecols="auto", timeformat="auto"):
    """Spaltenaufbau bestimmen: Zeitspalten-Gruppen, Wertespalten, deren Zeitspalte und eindeutige Namen."""
    groups = _detect_time_groups(header, sample, timecols, timeformat)
    if not groups:
        return None
    tset = {c for g in groups for c in g}
    width = max([len(header)] + [len(r) for r in sample[:60]])
    vcols = [i for i in range(width) if i not in tset]
    # Jede Wertespalte gehört zur nächsten Zeitspalte links davon (sonst zur ersten)
    owners = []
    for i in vcols:
        left = [k for k, g in enumerate(groups) if g[0] < i]
        owners.append(left[-1] if left else 0)
    # Namen: vollständiger Spaltentext, doppelte Namen eindeutig machen
    names, seen = [], {}
    for i in vcols:
        n = (header[i] if i < len(header) else "") or f"Spalte {i + 1}"
        if n in seen:
            seen[n] += 1
            n = f"{n} ({seen[n]})"
        else:
            seen[n] = 1
        names.append(n)
    return {"groups": groups, "vcols": vcols, "owners": owners, "names": names}


def _wide_rows(rows, st, tp, num, progress=None, first_ok=False):
    """Datenzeilen verarbeiten -> (gt, own, vs, units, rows, skipped).

    Speicher sparen: Alle Kurven einer Zeitspalte teilen sich EINE Zeitachse (gt), solange sie lückenlos sind.
    Erst wenn einer Kurve ein Wert fehlt, bekommt sie eine eigene Zeitachse (own)."""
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
            if ts != last_s:                    # mehrere Zeitspalten mit gleichem Text: nur einmal umwandeln
                last_s, last_t = ts, tp.parse(ts)
            times.append(last_t)
        if all(t is None for t in times):
            if not first_ok and units is None:
                units = r          # mögliche Einheitenzeile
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
                own[j] = gt[gi][:len(va)]          # ab hier eigene Zeitachse (Kopie bis zur Lücke)
    return gt, own, vs, units, nrows, skipped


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


def _parse_wide(pf, header, sample, rest, tp, num, timecols="auto", progress=None, timeformat="auto", parallel=None):
    st = _wide_setup(header, sample, timecols, timeformat)
    if not st:
        pf.error = "Keine Zeitstempel-Spalte erkannt"
        return
    res = parallel(st) if parallel else None          # None = nicht parallel möglich -> wie bisher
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
            "tkey": self.tkey,             # gleicher Schlüssel = gemeinsame Zeitachse
            "segments": self.segments,     # [t_von, t_bis, Index in files] je Datei – für die Herkunft am Lineal
        }

    def to_bytes(self, part: str = "tv") -> bytes:
        """Binärformat: uint32 n, 4 Byte Füllung, dann (je nach part) n x float64 Zeit und/oder Wert (little endian)."""
        arrs = [a for p, a in (("t", self.t), ("v", self.v)) if p in part]
        if sys.byteorder != "little":
            arrs = [array("d", a) for a in arrs]
            for a in arrs:
                a.byteswap()
        n = len(self.t)
        return n.to_bytes(4, "little") + b"\0\0\0\0" + b"".join(a.tobytes() for a in arrs)


class _Merger:
    """Führt die Blöcke einer Kurve aus mehreren Dateien zusammen.

    Speicher/Zeit sparen: Kurven aus denselben Zeitspalten (dieselben Zeit-Objekte, z. B. Zeit;A;B;C in
    jeder Tagesdatei) werden nur EINMAL sortiert und zusammengefügt; alle bekommen dieselbe Zeitachse.
    Doppelte Zeitstempel: der Wert aus der später sortierten Datei gilt.
    """

    def __init__(self):
        self._plans = {}

    def _plan(self, tchunks):
        key = tuple(id(t) for t in tchunks)
        hit = self._plans.get(key)
        if hit:
            return hit
        if len(tchunks) == 1:
            t = tchunks[0]                       # nur eine Datei: keine Kopie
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
            perm = sorted(range(len(t)), key=t.__getitem__)          # stabil
            t = array("d", (t[i] for i in perm))
            dup = any(a == b for a, b in zip(t, t[1:]))
        if dup:
            last = len(t) - 1
            keep = array("q", (i for i in range(len(t)) if i == last or t[i] != t[i + 1]))
            drops = array("q", (i for i in range(last) if t[i] == t[i + 1]))
            t = array("d", (t[i] for i in keep))
        plan = (t, perm, keep, drops, tchunks)          # tchunks festhalten, damit id() eindeutig bleibt
        self._plans[key] = plan
        return plan

    def merge(self, chunks):
        """chunks: Liste (t, v, dateiname) -> (t, v, konflikte, segmente[(t0, t1, dateiname)])"""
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
    """Kurven mit inhaltlich identischen Zeitstempeln teilen sich eine Zeitachse. Liefert Anzahl Achsen."""
    canon = {}
    for c in curves:
        t = c.t
        key = (len(t), t[0], t[-1], hashlib.blake2b(memoryview(t), digest_size=16).digest())
        hit = canon.get(key)
        if hit is None:
            canon[key] = t
        elif hit is not t and hit == t:
            c.t = hit                            # Duplikat freigeben, gemeinsame Achse verwenden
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
    """Schnittstelle für Datenquellen. Weitere Quellen (z. B. Datenbank) implementieren dieselben Methoden:
    load(...) -> dict mit Kurven-Metadaten, curves -> Liste von Curve-Objekten (t/v-Arrays)."""
    kind = "abstract"
    curves: list = []

    def load(self, *args, **kwargs) -> dict:  # pragma: no cover
        raise NotImplementedError


class CsvFolderSource(DataSource):
    kind = "csv-folder"

    def __init__(self) -> None:
        self._cache: dict = {}   # pfad -> (mtime, größe, optionen, ParsedFile)
        self.curves: list = []
        self.folder = None
        self.files: list = []

    def list_files(self, folder: str, recursive: bool = False) -> list:
        folder = os.path.abspath(os.path.expanduser(folder))
        if not os.path.isdir(folder):
            raise FileNotFoundError(f"Ordner nicht gefunden: {folder}")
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
             exclude: list | None = None, pattern: str = "", progress=None, cancel=None, workers: int = 1) -> dict:
        """progress(dict) meldet Fortschritt: phase, pct (0..100), file, index, count.
        cancel() -> True bricht das Laden ab (LoadCancelled); der bisherige Datenstand bleibt dann unverändert.
        workers > 1: große Dateien auf so vielen Prozessorkernen lesen (siehe parallel.py)."""
        import parallel as _par
        restore = _par.lower_priority(thread_only=True)     # Einlesen mit niedriger Priorität
        par = _par.ParallelReader(workers) if workers and workers > 1 else None
        try:
            return self._load(folder, recursive, options, exclude, pattern, progress, cancel, par)
        finally:
            if par is not None:
                par.close()
            restore()

    def _load(self, folder, recursive, options, exclude, pattern, progress, cancel, par):
        folder = os.path.abspath(os.path.expanduser(folder))
        paths = self.list_files(folder, recursive)
        excl = set(exclude or [])
        pats = [x.strip() for x in (pattern or "").split(";") if x.strip()]
        okey = json.dumps(options or {}, sort_keys=True)

        parsed, file_info = [], []
        sizes = {}
        for p in paths:
            try:
                sizes[p] = os.path.getsize(p)
            except OSError:
                sizes[p] = 0
        total_bytes = sum(sizes.values()) or 1
        done_bytes = 0
        prog = progress or (lambda _d: None)
        stop = cancel or (lambda: False)

        def report(d):
            if stop():
                raise LoadCancelled()
            prog(d)
        for idx, p in enumerate(paths):
            rel = os.path.relpath(p, folder)
            base_pct = done_bytes / total_bytes * 92
            report({"phase": "read", "pct": base_pct, "file": rel, "index": idx + 1, "count": len(paths)})
            done_bytes += sizes.get(p, 0)
            info = {"name": rel, "rows": 0, "skipped": 0, "curves": 0, "format": "", "error": None, "encoding": "",
                    "excluded": False, "size": 0}
            if rel in excl or (pats and not any(fnmatch.fnmatch(os.path.basename(p).lower(), x.lower()) for x in pats)):
                info["excluded"] = True
                info["format"] = "ausgeschlossen" if rel in excl else "passt nicht zum Dateifilter"
                file_info.append(info)
                continue
            try:
                st = os.stat(p)
            except OSError:
                continue
            c = self._cache.get(p)
            if c and c[0] == st.st_mtime and c[1] == st.st_size and c[2] == okey:
                pf = c[3]
            else:
                span = sizes.get(p, 0) / total_bytes * 92
                pf = parse_file(p, options, (lambda f, b=base_pct, sp=span, r=rel, i=idx: report(
                    {"phase": "read", "pct": b + sp * f, "file": r, "index": i + 1, "count": len(paths)})), par=par)
                self._cache[p] = (st.st_mtime, st.st_size, okey, pf)
            parsed.append(pf)
            info.update({"rows": pf.rows, "skipped": pf.skipped, "curves": len(pf.curves), "encoding": pf.encoding,
                         "format": pf.fmt, "error": pf.error, "size": st.st_size})
            file_info.append(info)
        # Cache von nicht mehr vorhandenen Dateien entfernen
        for p in list(self._cache):
            if p not in paths:
                del self._cache[p]

        order, chunks, units, files = [], {}, {}, {}
        for pf in parsed:
            fname = os.path.relpath(pf.path, folder)
            for name, tv in pf.curves.items():
                if name not in chunks:
                    order.append(name)
                    chunks[name] = []
                    files[name] = []
                chunks[name].append((tv[0], tv[1], fname))
                files[name].append(fname)
                if name in pf.units and name not in units:
                    units[name] = pf.units[name]

        report({"phase": "merge", "pct": 93, "file": "", "index": len(paths), "count": len(paths)})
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
        self.curves, self.folder, self.files = curves, folder, file_info
        return {"folder": folder, "files": file_info, "curves": [c.meta() for c in curves], "axes": self.axes}


def preview_file(path: str, options: dict | None = None, lines: int = 12) -> dict:
    """Rohzeilen + Ergebnis der Erkennung für den Import-Assistenten."""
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


DataStore = CsvFolderSource   # Abwärtskompatibilität
