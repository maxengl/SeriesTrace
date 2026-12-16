# SPDX-License-Identifier: MIT
"""
SeriesTrace - text library for the Python part (server messages, file dialogs, file-format descriptions).

The texts live in the same files as the texts of the window: web/lang/<language>.js. This module reads the
simple  'key': 'text',  lines of such a file, so a translation only has to be done once.

    t("srv.folderNotFound", folder=path)   ->  "Ordner nicht gefunden: C:\\Daten"

Missing keys fall back to German, then to the key itself.
"""

from __future__ import annotations

import os
import re
import sys

_BASE = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
_LANG_DIR = os.path.join(_BASE, "web", "lang")
_LINE = re.compile(r"^\s*'((?:[^'\\]|\\.)+)':\s*'((?:[^'\\]|\\.)*)',?\s*(?://.*)?$")
_cache: dict = {}
_current = "de"


def _unescape(s: str) -> str:
    return re.sub(r"\\(.)", lambda m: {"n": "\n", "t": "\t"}.get(m.group(1), m.group(1)), s)


def _load(code: str) -> dict:
    if code not in _cache:
        texts = {}
        path = os.path.join(_LANG_DIR, f"{code}.js")
        try:
            with open(path, "r", encoding="utf-8") as fh:
                for line in fh:
                    m = _LINE.match(line)
                    if m:
                        texts[_unescape(m.group(1))] = _unescape(m.group(2))
        except OSError:
            pass
        _cache[code] = texts
    return _cache[code]


def set_language(code: str | None) -> None:
    """Language of server texts (same code as in the window's settings, e.g. 'de')."""
    global _current
    code = (code or "de").strip().lower()
    _current = code if re.fullmatch(r"[a-z]{2}", code) and _load(code) else "de"


def t(key: str, **params) -> str:
    text = _load(_current).get(key)
    if text is None:
        text = _load("de").get(key, key)
    if params:
        text = re.sub(r"\{(\w+)\}", lambda m: str(params[m.group(1)]) if m.group(1) in params else m.group(0), text)
    return text
