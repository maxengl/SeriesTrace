# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Maximilian Engl
"""Create the software bill of materials (SBOM, CycloneDX 1.6) from the BUILT program folder - after BSI TR-03183-2.

Usage (after PyInstaller, with the same Python that built it):
    python tools/make_sbom.py dist/SeriesTrace --out dist/SeriesTrace/sbom.cdx.json      (version from app.py)

Contents:
* every delivered file with SHA-256 (completeness, verifiability),
* the detected third-party components with their EXACT version and identifiers (CPE/purl) so that scanners
  such as Dependency-Track, Grype or OSV-Scanner can match known vulnerabilities (CVE).
The versions come from the Python used for the build (the same libraries are in the program folder),
on Windows additionally from the version information of the DLL files.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys
import uuid

CPE = "cpe:2.3:a:{v}:{p}:{ver}:*:*:*:*:*:*:*"

# manufacturer/creator of SeriesTrace and of the SBOM
OWNER = {"name": "Maximilian Engl", "url": ["https://github.com/maxengl/seriestrace"]}

# manufacturers of the third-party components (BSI TR-03183-2: "Component Creator")
MAKERS = {
    "CPython": ("Python Software Foundation", "https://www.python.org"),
    "OpenSSL": ("OpenSSL Foundation", "https://www.openssl.org"),
    "Tcl": ("Tcl Core Team", "https://www.tcl-lang.org"),
    "Tk": ("Tcl Core Team", "https://www.tcl-lang.org"),
    "libffi": ("libffi project", "https://sourceware.org/libffi/"),
    "Expat": ("libexpat project", "https://libexpat.github.io"),
    "SQLite": ("SQLite Consortium", "https://www.sqlite.org"),
    "Microsoft Visual C++ Runtime": ("Microsoft Corporation", "https://www.microsoft.com"),
    "zlib": ("Jean-loup Gailly, Mark Adler", "https://zlib.net"),
    "zlib-ng": ("zlib-ng project", "https://github.com/zlib-ng/zlib-ng"),
    "PyInstaller (Bootloader)": ("PyInstaller Development Team", "https://pyinstaller.org"),
}


def maker(name):
    m = MAKERS.get(name)
    return {"name": m[0], "url": [m[1]]} if m else None


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def file_version(path):
    """File version from the Windows version resource (None if missing or not Windows)."""
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        from ctypes import wintypes
        ver = ctypes.WinDLL("version")
        size = ver.GetFileVersionInfoSizeW(path, None)
        if not size:
            return None
        buf = ctypes.create_string_buffer(size)
        if not ver.GetFileVersionInfoW(path, 0, size, buf):
            return None
        p, n = ctypes.c_void_p(), wintypes.UINT()
        if not ver.VerQueryValueW(buf, "\\", ctypes.byref(p), ctypes.byref(n)) or not n.value:
            return None

        class FFI(ctypes.Structure):
            _fields_ = [(k, wintypes.DWORD) for k in ("sig", "struc", "ms", "ls", "pms", "pls", "mask", "flags",
                                                      "os", "type", "sub", "dms", "dls")]
        f = ctypes.cast(p, ctypes.POINTER(FFI)).contents
        return f"{f.ms >> 16}.{f.ms & 0xFFFF}.{f.ls >> 16}.{f.ls & 0xFFFF}"
    except Exception:                    # noqa: BLE001
        return None


def known_versions():
    """Versions of the libraries of the building Python (PyInstaller copies them)."""
    out = {"python": "%d.%d.%d" % sys.version_info[:3]}
    try:
        import ssl
        m = re.search(r"OpenSSL (\d+\.\d+\.\d+[a-z]?)", ssl.OPENSSL_VERSION)
        if m:
            out["openssl"] = m.group(1)
    except Exception:                    # noqa: BLE001
        pass
    try:
        import tkinter
        out["tcl"] = tkinter.Tcl().eval("info patchlevel")
    except Exception:                    # noqa: BLE001
        pass
    try:
        import zlib
        out["zlib"] = zlib.ZLIB_RUNTIME_VERSION
    except Exception:                    # noqa: BLE001
        pass
    try:
        import pyexpat
        out["expat"] = pyexpat.EXPAT_VERSION.replace("expat_", "")
    except Exception:                    # noqa: BLE001
        pass
    try:
        import sqlite3
        out["sqlite"] = sqlite3.sqlite_version
    except Exception:                    # noqa: BLE001
        pass
    try:
        from importlib.metadata import version
        out["pyinstaller"] = version("pyinstaller")
    except Exception:                    # noqa: BLE001
        pass
    return out


# (file pattern, component, version key, CPE vendor/product, purl, licence, description)
RULES = [
    (r"^python3\d*\.dll$|^libpython3", "CPython", "python", ("python", "python"), "pkg:generic/cpython@{ver}",
     "PSF-2.0", "Python-Laufzeit"),
    (r"^lib(crypto|ssl)-[\d_]+(-x64)?\.dll$|^lib(crypto|ssl)\.so", "OpenSSL", "openssl", ("openssl", "openssl"),
     "pkg:generic/openssl@{ver}", "Apache-2.0", "Kryptobibliothek (über Python-Module hashlib/ssl)"),
    (r"^tcl\d+t?\.dll$|^libtcl", "Tcl", "tcl", ("tcl", "tcl"), "pkg:generic/tcl@{ver}", "TCL",
     "Skriptsprache für tkinter (Datei-Dialoge)"),
    (r"^tk\d+t?\.dll$|^libtk", "Tk", "tcl", ("tcl", "tk"), "pkg:generic/tk@{ver}", "TCL",
     "Oberflächenbibliothek für tkinter (Datei-Dialoge)"),
    (r"^libffi-\d+\.dll$|^libffi\.so", "libffi", None, ("libffi_project", "libffi"), "pkg:generic/libffi@{ver}",
     "MIT", "Aufruf von System-Funktionen (Python-Modul ctypes)"),
    (r"^pyexpat\.pyd$|^pyexpat\.", "Expat", "expat", ("libexpat_project", "libexpat"), "pkg:generic/expat@{ver}",
     "MIT", "XML-Parser (statisch im Python-Modul pyexpat)"),
    (r"^_sqlite3\.pyd$|^sqlite3\.dll$", "SQLite", "sqlite", ("sqlite", "sqlite"), "pkg:generic/sqlite@{ver}",
     "blessing", "Datenbank (Python-Modul sqlite3)"),
    (r"^vcruntime140(_1)?\.dll$", "Microsoft Visual C++ Runtime", None, ("microsoft", "visual_c\\+\\+"),
     "pkg:generic/microsoft-vc-runtime@{ver}", None, "C-Laufzeitbibliothek von Microsoft (mit Python ausgeliefert)"),
]


def build(folder, version, name="SeriesTrace"):
    vers = known_versions()
    files, found = [], {}
    for root, _dirs, names in os.walk(folder):
        for fn in sorted(names):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, folder).replace(os.sep, "/")
            if rel == "sbom.cdx.json":
                continue
            entry = {"type": "file", "name": rel, "hashes": [{"alg": "SHA-256", "content": sha256(full)}]}
            fv = file_version(full) if fn.lower().endswith((".dll", ".pyd", ".exe")) else None
            if fv:
                entry["version"] = fv
            files.append(entry)
            for pat, comp, key, (vendor, product), purl, lic, desc in RULES:
                if re.search(pat, fn, re.I):
                    ver = (vers.get(key) if key else None) or fv or "unbekannt"
                    c = found.setdefault(comp, {"files": [], "ver": ver, "cpe": (vendor, product), "purl": purl,
                                                "lic": lic, "desc": desc})
                    c["files"].append(rel)
    if "zlib" in vers and "CPython" in found:            # on Windows statically linked into the Python DLL
        zv = vers["zlib"]
        if "zlib-ng" in zv:                               # newer Python versions use zlib-ng
            try:
                import zlib
                zv = getattr(zlib, "ZLIBNG_VERSION", "") or "unbekannt"
            except Exception:                    # noqa: BLE001
                zv = "unbekannt"
            found["zlib-ng"] = {"files": found["CPython"]["files"], "ver": zv, "cpe": ("zlib-ng", "zlib-ng"),
                                "purl": "pkg:generic/zlib-ng@{ver}", "lic": "Zlib",
                                "desc": "Kompression (in der Python-Laufzeit)"}
        else:
            found["zlib"] = {"files": found["CPython"]["files"], "ver": zv, "cpe": ("zlib", "zlib"),
                             "purl": "pkg:generic/zlib@{ver}", "lic": "Zlib", "desc": "Kompression (in der Python-Laufzeit)"}

    comps = []
    for comp, c in sorted(found.items()):
        ver = c["ver"]
        item = {"type": "library", "bom-ref": f"{comp}@{ver}", "name": comp, "version": ver,
                "description": c["desc"],
                "properties": [{"name": "seriestrace:files", "value": ", ".join(c["files"])}]}
        if ver != "unbekannt":
            item["cpe"] = CPE.format(v=c["cpe"][0], p=c["cpe"][1].replace("\\", ""), ver=ver)
            item["purl"] = c["purl"].format(ver=ver)
        if c["lic"]:
            item["licenses"] = [{"license": {"id": c["lic"]}}]
        if maker(comp):
            item["manufacturer"] = maker(comp)
        comps.append(item)
    if "pyinstaller" in vers:
        v = vers["pyinstaller"]
        comps.append({"type": "library", "bom-ref": f"PyInstaller@{v}", "name": "PyInstaller (Bootloader)",
                      "version": v, "purl": f"pkg:pypi/pyinstaller@{v}",
                      "cpe": CPE.format(v="pyinstaller", p="pyinstaller", ver=v),
                      "licenses": [{"expression": "GPL-2.0-or-later WITH Bootloader-exception"}],
                      "description": "Startprogramm der EXE (SeriesTrace.exe)",
                      "manufacturer": maker("PyInstaller (Bootloader)")})
    return {
        "bomFormat": "CycloneDX", "specVersion": "1.6", "serialNumber": f"urn:uuid:{uuid.uuid4()}", "version": 1,
        "metadata": {
            "timestamp": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "tools": {"components": [{"type": "application", "name": "tools/make_sbom.py",
                                      "manufacturer": OWNER}]},
            "authors": [{"name": OWNER["name"]}],           # creator of the SBOM
            "manufacturer": OWNER,                          # manufacturer of the product
            "lifecycles": [{"phase": "build"}],             # created from the built program
            "component": {"type": "application", "bom-ref": f"{name}@{version}", "name": name, "version": version,
                          "manufacturer": OWNER, "licenses": [{"license": {"id": "MIT"}}],
                          "purl": f"pkg:github/maxengl/seriestrace@v{version}",
                          "description": "Lokales Werkzeug zur Anzeige, Analyse und zum Export von Zeitreihen aus CSV-Dateien"},
            "properties": [{"name": "seriestrace:build-python", "value": sys.version.split()[0]},
                           {"name": "seriestrace:hinweis", "value": "Edge/Chrome werden nicht mitgeliefert (Teil des Systems)."}],
        },
        "components": comps + files,
        "dependencies": [{"ref": f"{name}@{version}", "dependsOn": [c["bom-ref"] for c in comps]}],
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("folder")
    ap.add_argument("--version", help="Version von SeriesTrace (sonst aus --version-from)")
    ap.add_argument("--version-from", default=os.path.join(os.path.dirname(__file__), "..", "app.py"),
                    help="Datei mit VERSION = \"x.y.z\" (Standard: app.py)")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    version = a.version
    if not version:
        with open(a.version_from, encoding="utf-8") as fh:
            version = re.search(r'VERSION = "([^"]+)"', fh.read()).group(1)
    bom = build(a.folder, version)
    with open(a.out, "w", encoding="utf-8") as fh:
        json.dump(bom, fh, ensure_ascii=False, indent=1)
    libs = [c for c in bom["components"] if c["type"] == "library"]
    print(f"SBOM: {len(libs)} Komponenten, {len(bom['components']) - len(libs)} Dateien -> {a.out}")
    for c in libs:
        print(f"  {c['name']} {c['version']}")
    if any(c["version"] == "unbekannt" for c in libs):
        print("::warning::Für mindestens eine Komponente ist die Version unbekannt – SBOM prüfen.")


if __name__ == "__main__":
    main()
